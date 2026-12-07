"""Family classification from text: keyword rules first, the LLM only when rules hesitate."""

import re
import unicodedata

from ..families import Family

RULES: list[tuple[Family, str, tuple[str, ...]]] = [
    (Family.PAYROLL, "payslip", ("bulletin de paie", "bulletin de salaire", "net a payer", "cotisations salariales")),
    (Family.BANK, "bank_statement", ("releve de compte", "solde crediteur", "solde debiteur", "ancien solde", "nouveau solde")),
    (Family.LEGAL, "kbis", ("extrait kbis", "k bis", "registre du commerce", "greffe du tribunal")),
    (Family.LEGAL, "articles", ("statuts constitutifs", "statuts de la societe")),
    (Family.LEGAL, "meeting_minutes", ("proces-verbal", "assemblee generale")),
    (Family.ADMIN, "vehicle_registration", ("certificat d'immatriculation", "carte grise")),
    (Family.ADMIN, "vigilance_certificate", ("attestation de vigilance",)),
    (Family.ADMIN, "tax_notice", ("avis d'imposition", "cotisation fonciere")),
    (Family.CONTRACT, "contract", ("contrat de", "conditions generales", "il a ete convenu", "avenant n")),
    (Family.EXPENSE, "receipt", ("ticket", "recu", "merci de votre visite", "cb ", "carte bancaire")),
    (Family.PURCHASE, "invoice", ("facture", "invoice", "avoir")),
]


def _norm(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.lower())
    return "".join(c for c in text if not unicodedata.combining(c))


def classify(text: str, filename: str | None = None) -> tuple[Family, str, float]:
    """Return (family, document_type, confidence). OTHER with low confidence when nothing matches."""
    haystack = _norm(f"{filename or ''} {text}")
    scores: dict[tuple[Family, str], int] = {}
    for family, doc_type, words in RULES:
        hits = sum(len(re.findall(re.escape(w), haystack)) for w in words)
        if hits:
            scores[(family, doc_type)] = hits
    if not scores:
        return Family.OTHER, "unknown", 0.3
    (family, doc_type), best = max(scores.items(), key=lambda kv: kv[1])
    total = sum(scores.values())
    return family, doc_type, round(min(0.99, 0.5 + 0.5 * best / total), 2)
