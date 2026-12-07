from tests.conftest import auth, photo, upload_and_submit

REVIEWER = auth("lib", "Reviewer,Tech", "Lib")


def test_folders_by_domain_party_period(client):
    ids = [upload_and_submit(client, [photo(100 + i)], family="purchase", headers=REVIEWER) for i in range(3)]
    root = client.get("/v1/folders?axis=domain", headers=REVIEWER).json()
    purchase = next(f for f in root["folders"] if f["id"] == "purchase")
    assert purchase["count"] >= 3 and root["documents"] == []
    assert "Paie" in root["hidden"]  # a reviewer never sees the payroll domain

    in_family = client.get("/v1/folders?axis=domain&path=purchase", headers=REVIEWER).json()
    assert in_family["path"][0]["label"] == "Achat" and in_family["folders"]
    party = in_family["folders"][0]
    in_party = client.get(f"/v1/folders?axis=domain&path=purchase&path={party['id']}", headers=REVIEWER).json()
    assert in_party["total"] == party["count"] and in_party["folders"][0]["id"].isdigit()  # years

    by_party = client.get(f"/v1/folders?axis=party&path={party['id']}", headers=REVIEWER).json()
    assert any(f["id"] == "invoices" for f in by_party["folders"])

    months = client.get("/v1/folders?axis=period", headers=REVIEWER).json()
    month = months["folders"][0]["id"]
    in_month = client.get(f"/v1/folders?axis=period&path={month}", headers=REVIEWER).json()
    assert in_month["total"] >= 1 and in_month["folders"]

    smart = {f["id"]: f["count"] for f in client.get("/v1/smart-folders", headers=REVIEWER).json()}
    assert set(smart) == {"to_validate", "expiring", "notice_soon", "duplicates"}
    assert client.get("/v1/parties?q=", headers=REVIEWER).status_code == 200
    assert all(client.get(f"/v1/documents/{i}", headers=REVIEWER).status_code == 200 for i in ids)


def under_review(client, start: int) -> str:
    """The mock extractor flags about half the invoices for review: take the first one that is."""
    for seed in range(start, start + 20):
        doc_id = upload_and_submit(client, [photo(seed)], family="purchase", headers=REVIEWER)
        if client.get(f"/v1/documents/{doc_id}", headers=REVIEWER).json()["status"] == "needs_review":
            return doc_id
    raise AssertionError("no document under review")


def test_reclassify_and_mark_duplicate(client):
    doc_id = under_review(client, 200)
    r = client.post(f"/v1/documents/{doc_id}/reclassify", headers=REVIEWER, json={"family": "contract"})
    assert r.status_code == 202
    detail = client.get(f"/v1/documents/{doc_id}", headers=auth("lib", "Reviewer,Legal", "Lib")).json()
    assert detail["family"] == "contract" and detail["sensitivity"] == "restricted"
    assert client.post(f"/v1/documents/{doc_id}/reclassify", headers=REVIEWER, json={"family": "payroll"}).status_code == 403

    first = upload_and_submit(client, [photo(300)], family="purchase", headers=REVIEWER)
    other = under_review(client, 301)
    r = client.post(f"/v1/documents/{other}/mark-duplicate", headers=REVIEWER, json={"of": first})
    assert r.json()["status"] == "duplicate" and r.json()["duplicate_of"] == first
    smart = {f["id"]: f["count"] for f in client.get("/v1/smart-folders", headers=REVIEWER).json()}
    assert smart["duplicates"] >= 1
