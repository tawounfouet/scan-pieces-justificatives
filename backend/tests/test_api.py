import io

from tests.conftest import auth, photo, text_pdf, upload_and_submit


def test_scan_review_validate_distribute(client):
    doc_id = upload_and_submit(client, [photo(1), photo(2)], family="purchase")
    detail = client.get(f"/v1/documents/{doc_id}", headers=auth()).json()
    assert detail["status"] in ("ready", "needs_review"), detail
    result = detail["result"]
    assert result["family"] == "purchase" and result["source"]["pages"] == 2
    assert result["parties"][0]["name"]["bbox"] is not None  # zones for the preview screen
    assert any(c["rule"] == "totals_balance" and c["status"] == "pass" for c in result["checks"])

    # The user corrects the due date, then validates.
    fixed = client.patch(f"/v1/documents/{doc_id}/fields", headers=auth(),
                         json={"fields": {"due_date": result["document_date"]["value"]}}).json()
    assert fixed["result"]["due_date"]["source"] == "user" and fixed["version"] == 2
    if detail["status"] == "needs_review":
        # A correction alone never distributes: validation stays an explicit human step.
        assert fixed["status"] == "needs_review"
        before = client.get(f"/v1/documents/{doc_id}/journey", headers=auth()).json()
        assert {d["target"]: d["status"] for d in before["deliveries"]}["erp"] == "waiting_validation"
    validated = client.post(f"/v1/documents/{doc_id}/validate", headers=auth()).json()
    assert validated["status"] == "ready"

    journey = client.get(f"/v1/documents/{doc_id}/journey", headers=auth()).json()
    status = {d["target"]: d["status"] for d in journey["deliveries"]}
    assert status == {"erp": "delivered", "hris": "not_applicable", "dms": "delivered",
                      "legal_tool": "linked", "data_platform": "delivered"}
    assert [h["label"] for h in journey["history"]][:3] == ["Créée", "Envoyée", "Données extraites"]

    page = client.get(f"/v1/documents/{doc_id}/pages/1", headers=auth()).json()
    assert client.get(page["url"].replace("http://testserver", "")).headers["content-type"] == "image/jpeg"

    csv_fr = client.get(f"/v1/documents/{doc_id}/export.csv?part=lines", headers=auth())
    assert csv_fr.status_code == 200 and "invoice_line" in csv_fr.text
    assert client.get(f"/v1/documents/{doc_id}/export.json", headers=auth()).json()["document_id"] == doc_id


def test_same_file_is_ingested_once(client):
    first = upload_and_submit(client, [photo(7)], family="expense")
    second = upload_and_submit(client, [photo(7)], family="expense")
    detail = client.get(f"/v1/documents/{second}", headers=auth()).json()
    assert detail["status"] == "duplicate" and detail["duplicate_of"] == first


def test_native_pdf_is_classified_from_its_text(client):
    pdf = text_pdf(["BANQUE EXEMPLE", "Releve de compte", "Ancien solde 1000,00", "Nouveau solde 1200,00"])
    doc_id = upload_and_submit(client, [pdf], content_type="application/pdf", filename="releve.pdf", channel="file_import")
    detail = client.get(f"/v1/documents/{doc_id}", headers=auth()).json()
    assert detail["family"] == "bank" and detail["result"]["payload"]["kind"] == "statement"
    assert detail["channel"] == "file_import"


def test_payroll_is_visible_to_hr_only(client):
    hr = auth("rh1", "HR", "Service RH")
    export = "matricule;periode;brut;cotisations;net;net_imposable\nEMP-001;2026-11;3000,00;660,00;2340,00;2400,00\n"
    pdf = text_pdf(["BULLETIN DE PAIE", "Periode 2026-11", "Net a payer 2340,00"])
    r = client.post("/v1/imports/payroll", headers=hr,
                    files=[("export", ("export.csv", io.BytesIO(export.encode()), "text/csv")),
                           ("files", ("EMP-001_2026-11.pdf", io.BytesIO(pdf), "application/pdf"))])
    assert r.status_code == 200, r.text
    row = r.json()["rows"][0]
    assert row["status"] == "needs_review", row  # HR validates the batch before distribution
    doc_id = row["document_id"]
    bulk = client.post("/v1/documents/validate", headers=hr, json={"ids": [doc_id]}).json()
    assert bulk["validated"] == 1
    assert client.get(f"/v1/documents/{doc_id}", headers=hr).status_code == 200
    assert client.get(f"/v1/documents/{doc_id}", headers=auth("compta", "Reviewer")).status_code == 404
    ids = [i["id"] for i in client.get("/v1/documents", headers=auth("compta", "Reviewer")).json()["items"]]
    assert doc_id not in ids
    journey = client.get(f"/v1/documents/{doc_id}/journey", headers=hr).json()
    assert {d["target"]: d["status"] for d in journey["deliveries"]}["hris"] == "delivered"
    # Same employee and period again: flagged as duplicate.
    again = client.post("/v1/imports/payroll", headers=hr,
                        files=[("export", ("export.csv", io.BytesIO(export.encode()), "text/csv")),
                               ("files", ("EMP-001_2026-11.pdf", io.BytesIO(pdf + b" "), "application/pdf"))]).json()
    assert again["rows"][0]["status"] == "needs_review"


def test_auth_and_errors(client):
    assert client.get("/v1/documents").status_code == 401
    r = client.get("/v1/documents/doc_missing", headers=auth())
    assert r.status_code == 404 and r.headers["content-type"].startswith("application/problem+json")
    families = client.get("/v1/families", headers=auth()).json()
    assert {f["id"] for f in families} >= {"purchase", "payroll", "contract", "legal"}


def test_demo_token_name_is_percent_decoded(client):
    """Apps percent-encode the display name: some webviews send raw UTF-8 headers as Latin-1."""
    r = client.get("/v1/me", headers={"Authorization": "Bearer dev:compta:Reviewer:Comptabilit%C3%A9"})
    assert r.status_code == 200
    assert r.json()["name"] == "Comptabilité"
