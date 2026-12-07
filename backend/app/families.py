"""Registry of document families: sensitivity, access, retention, extraction and routing.

Adding a family means adding an entry here (and, for real extraction, a mapping in the
extractor). The rest of the pipeline reads everything from this registry.
"""

from dataclasses import dataclass, field
from enum import StrEnum


class Family(StrEnum):
    PURCHASE = "purchase"
    EXPENSE = "expense"
    BANK = "bank"
    SALE = "sale"
    PAYROLL = "payroll"
    CONTRACT = "contract"
    LEGAL = "legal"
    ADMIN = "admin"
    OTHER = "other"


class Sensitivity(StrEnum):
    INTERNAL = "internal"
    PERSONAL = "personal"
    CONFIDENTIAL = "confidential"
    RESTRICTED = "restricted"
    HIGHLY_SENSITIVE = "highly_sensitive"


class Role(StrEnum):
    SCANNER = "Scanner"      # sees own documents
    REVIEWER = "Reviewer"    # accounting: internal + personal + confidential of their entity
    TREASURY = "Treasury"    # bank, admin and tax documents
    LEGAL = "Legal"          # contracts, legal and corporate
    HR = "HR"                # payroll and employment documents
    TECH = "Tech"            # raw JSON, reprocess (never bypasses sensitivity)
    ADMIN = "Admin"


class Target(StrEnum):
    ERP = "erp"
    HRIS = "hris"
    DMS = "dms"
    LEGAL_TOOL = "legal_tool"
    DATA_PLATFORM = "data_platform"


TARGET_LABELS = {
    Target.ERP: "ERP comptable",
    Target.HRIS: "SIRH",
    Target.DMS: "GED",
    Target.LEGAL_TOOL: "Outil juridique",
    Target.DATA_PLATFORM: "Data platform",
}


@dataclass(frozen=True)
class FamilyDef:
    family: Family
    label: str
    sensitivity: Sensitivity
    roles: tuple[Role, ...]
    retention_years: int
    retention_from: str
    document_types: tuple[str, ...]
    docintel_model: str | None
    real_extraction: bool  # False = simulated until the family's quality gate is passed
    phase: str
    targets: dict[Target, str] = field(default_factory=dict)  # what each target receives


FAMILIES: dict[Family, FamilyDef] = {
    f.family: f
    for f in [
        FamilyDef(
            Family.PURCHASE, "Achat", Sensitivity.INTERNAL, (Role.REVIEWER,), 10, "clôture de l'exercice",
            ("invoice", "credit_note", "purchase_order", "delivery_note"), "prebuilt-invoice", True, "MVP",
            {Target.ERP: "Écriture fournisseur, rapprochement", Target.DMS: "Original",
             Target.LEGAL_TOOL: "Lien vers le contrat fournisseur", Target.DATA_PLATFORM: "Dépenses"},
        ),
        FamilyDef(
            Family.EXPENSE, "Note de frais", Sensitivity.PERSONAL, (Role.REVIEWER,), 10, "clôture de l'exercice",
            ("receipt", "hotel_invoice", "transport_ticket"), "prebuilt-receipt", True, "MVP",
            {Target.ERP: "Écriture, remboursement", Target.DMS: "Original", Target.DATA_PLATFORM: "Dépenses"},
        ),
        FamilyDef(
            Family.BANK, "Banque", Sensitivity.CONFIDENTIAL, (Role.REVIEWER, Role.TREASURY), 10, "clôture de l'exercice",
            ("bank_statement", "transaction_notice", "loan_schedule", "rib"), "prebuilt-layout", True, "MVP",
            {Target.ERP: "Rapprochement, trésorerie", Target.DMS: "Original",
             Target.LEGAL_TOOL: "Emprunts, garanties", Target.DATA_PLATFORM: "Trésorerie"},
        ),
        FamilyDef(
            Family.SALE, "Vente", Sensitivity.INTERNAL, (Role.REVIEWER,), 10, "clôture de l'exercice",
            ("invoice", "credit_note", "quote", "customer_order"), "prebuilt-invoice", False, "V1",
            {Target.ERP: "Écriture client, relances", Target.DMS: "Original",
             Target.LEGAL_TOOL: "Lien vers le contrat client", Target.DATA_PLATFORM: "Chiffre d'affaires"},
        ),
        FamilyDef(
            Family.PAYROLL, "Paie", Sensitivity.HIGHLY_SENSITIVE, (Role.HR,), 5, "date de paiement",
            ("payslip", "employment_contract", "urssaf_certificate", "dsn_summary"), None, False, "V1",
            {Target.ERP: "Écriture de paie", Target.HRIS: "Données par salarié, bulletin",
             Target.DMS: "Original, accès RH", Target.DATA_PLATFORM: "Agrégats anonymisés"},
        ),
        FamilyDef(
            Family.CONTRACT, "Contrat", Sensitivity.RESTRICTED, (Role.LEGAL,), 5, "fin des engagements",
            ("contract", "amendment", "terms", "lease", "insurance_policy"), None, False, "V2",
            {Target.ERP: "Engagements, échéanciers", Target.DMS: "Original",
             Target.LEGAL_TOOL: "Parties, échéances, préavis", Target.DATA_PLATFORM: "Engagements"},
        ),
        FamilyDef(
            Family.LEGAL, "Juridique", Sensitivity.RESTRICTED, (Role.LEGAL,), 5, "radiation du RCS",
            ("kbis", "articles", "meeting_minutes", "power_of_attorney", "shareholders_agreement"), None, False, "V2",
            {Target.DMS: "Original", Target.LEGAL_TOOL: "Registres, mandats, dirigeants"},
        ),
        FamilyDef(
            Family.ADMIN, "Administratif", Sensitivity.CONFIDENTIAL, (Role.TREASURY, Role.REVIEWER), 6, "dernière opération",
            ("vehicle_registration", "vigilance_certificate", "tax_notice", "vat_return"), None, False, "V2",
            {Target.ERP: "Écritures fiscales", Target.DMS: "Original",
             Target.LEGAL_TOOL: "Attestations de vigilance des tiers", Target.DATA_PLATFORM: "Échéances"},
        ),
        FamilyDef(
            Family.OTHER, "Autre", Sensitivity.CONFIDENTIAL, (Role.REVIEWER,), 10, "dépôt",
            ("unknown",), "prebuilt-layout", False, "MVP",
            {},
        ),
    ]
}


def family_def(family: str | Family) -> FamilyDef:
    return FAMILIES[Family(family)]
