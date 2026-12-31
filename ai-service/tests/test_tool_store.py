import asyncio
import hashlib
from datetime import datetime, timedelta, timezone

import pytest
from bson import ObjectId

from store import chat_store
from tool_store import is_unit_suspicious, tool_store
from tools import Tools

ME = ObjectId()
OTHER = ObjectId()
NOW = datetime.now(timezone.utc)


def run(coro):
    return asyncio.run(coro)


def add_batch(db, **fields):
    return db.batches.add(
        **{
            "createdBy": ME,
            "batchNumber": "B1",
            "batchSalt": "salt",
            "productId": "p1",
            "productName": "Aspirin",
            "brand": "Acme",
            "quantity": 10,
            "status": "completed",
            "expiryDate": NOW + timedelta(days=100),
            "createdAt": NOW,
            **fields,
        }
    )


def add_scan(db, batch, **fields):
    db.scans.add(
        **{
            "batch": batch["_id"],
            "manufacturer": batch["createdBy"],
            "unitIndex": 0,
            "visitorId": "v0",
            "city": "Pune",
            "country": "India",
            "createdAt": NOW - timedelta(days=3),
            **fields,
        }
    )


def scans(n, **fields):
    return [{"visitorId": "v0", "createdAt": NOW, **fields} for _ in range(n)]


def test_suspicious_rule_matches_the_backend():
    old = NOW - timedelta(days=3)
    assert not is_unit_suspicious(scans(10, createdAt=old), NOW)
    assert is_unit_suspicious([{"visitorId": str(i)} for i in range(4)], NOW)
    assert not is_unit_suspicious(scans(4), NOW)
    assert is_unit_suspicious(scans(5), NOW)
    assert is_unit_suspicious([{"visitorId": "v", "isSuspicious": True}], NOW)
    cities = [{"visitorId": "v", "city": c, "createdAt": NOW} for c in "abc"]
    assert is_unit_suspicious(cities, NOW)
    # Motor returns naive UTC datetimes.
    assert is_unit_suspicious(scans(5, createdAt=NOW.replace(tzinfo=None)), NOW)


def test_verification_counts_scans_of_the_unit(db):
    batch = add_batch(db)
    for i in range(4):
        add_scan(db, batch, visitorId=f"v{i}")
    add_scan(db, batch, unitIndex=1)

    result = run(tool_store.get_verification_data("salt:0"))

    assert "Scan Count for this Unit:** 4" in result
    assert "Verification Result: SUSPICIOUS" in result


@pytest.mark.parametrize(
    "fields, expected",
    [
        ({}, "Verification Result: AUTHENTIC"),
        ({"isRecalled": True}, "Verification Result: RECALLED"),
        ({"expiryDate": NOW - timedelta(days=2)}, "Verification Result: EXPIRED"),
        ({"status": "pending"}, "not confirmed on the blockchain"),
        ({"quantity": 0}, "No record found"),
    ],
)
def test_verification_follows_the_backend_rules(db, fields, expected):
    add_batch(db, **fields)
    assert expected in run(tool_store.get_verification_data("salt:0"))


def test_verification_rejects_a_tampered_or_out_of_range_code(db):
    add_batch(db)
    digest = hashlib.sha256(b"salt-3").hexdigest()
    assert "AUTHENTIC" in run(tool_store.get_verification_data(f"salt:3:{digest}"))
    for code in (f"salt:4:{digest}", "salt:10", "salt:x"):
        assert "No record found" in run(tool_store.get_verification_data(code))


@pytest.mark.parametrize("verified", [True, False])
def test_changing_medicines_needs_a_verified_email(db, verified):
    db.users.add(_id=ME, isEmailVerified=verified)
    item = db.cabinet_items.add(userId=ME, name="Aspirin", brand="Acme", isUserAdded=True)
    tools = Tools(str(ME))

    result = run(tools.update_medicine(str(item["_id"]), notes="new"))

    assert ("SUCCESS" in result) is verified
    assert ("notes" in db.cabinet_items.docs[0]) is verified
    assert "Aspirin" in run(tools.list_my_medicines())


def test_every_data_changing_tool_checks_the_email(db):
    db.users.add(_id=ME, isEmailVerified=False)
    tools = {tool.name: tool for tool in Tools(str(ME)).get_tools()}
    calls = {
        "add_medicine": {"name": "A", "brand": "B", "expiry_date": "2030-01-01"},
        "update_medicine": {"medicine_id": "x", "notes": "n"},
        "remove_medicine": {"medicine_id": "x"},
        "mark_dose_taken": {"medicine_id": "x"},
        "undo_dose": {"medicine_id": "x"},
        "add_reminder": {"medicine_id": "x", "time": "08:00"},
        "remove_reminder": {"medicine_id": "x", "reminder_index": 0},
    }
    for name, args in calls.items():
        assert "verify their email" in run(tools[name].ainvoke(args)), name


@pytest.mark.parametrize("filters", [{"product_id": "p1"}, {"batch_number": "B1"}])
def test_scan_filters_select_the_owners_batches(db, filters):
    mine = add_batch(db)
    theirs = add_batch(db, createdBy=OTHER, batchSalt="other")
    add_scan(db, mine)
    add_scan(db, theirs)

    result = run(tool_store.get_scan_geography(str(ME), **filters))

    assert [r["count"] for r in result] == [1]


def test_batches_digest_shows_scan_counts(db):
    add_scan(db, add_batch(db))
    result = run(tool_store.get_manufacturer_batches_data(str(ME)))
    assert "| B1 | Aspirin | 1 | Active |" in result


def test_search_input_is_matched_literally(db):
    add_batch(db, productName="Aspirin (100mg)")
    add_batch(db, productName="Aspirin 100mg", batchNumber="B2")
    db.prescriptions.add(userId=ME, content="take 5mg", status="completed")
    db.chat_sessions.add(user_id=str(ME), name="abc", updated_at=NOW)

    found = run(tool_store.search_batches(str(ME), "(100mg)"))

    assert [b["batchNumber"] for b in found] == ["B1"]
    assert run(tool_store.search_prescriptions_content(str(ME), ".*")) == []
    assert run(chat_store.list_sessions(str(ME), ".*")) == []


def test_batch_search_tool_finds_batches(db):
    add_batch(db)
    result = run(Tools(str(ME), role="manufacturer").search_batches("Aspirin"))
    assert "| B1 |" in result


def test_product_batch_count_ignores_other_manufacturers(db):
    db.products.add(createdBy=ME, productId="p1", name="Aspirin")
    add_batch(db)
    add_batch(db, createdBy=OTHER, batchSalt="other")

    assert run(tool_store.list_products(str(ME)))[0]["batchCount"] == 1


def test_categories_are_read_by_creator(db):
    db.categories.add(createdBy=ME, name="Painkiller")
    db.categories.add(createdBy=OTHER, name="Other")
    assert run(tool_store.get_all_categories(str(ME))) == ["Painkiller"]


def test_customer_cannot_read_manufacturer_views(db):
    db.products.add(createdBy=ME, productId="p1", name="Aspirin", brand="Acme")
    result = run(
        tool_store.get_view_data("/manufacturer/products", str(ME), "customer")
    )
    assert "Aspirin" not in result
    assert "not available" in result


def test_cabinet_recall_status_comes_from_the_right_batch(db):
    add_batch(db, createdBy=OTHER, batchSalt="other", isRecalled=False)
    add_batch(db, isRecalled=True)
    item = db.cabinet_items.add(
        userId=ME,
        name="Aspirin",
        brand="Acme",
        batchNumber="B1",
        salt="salt:0:hash",
        isUserAdded=False,
    )

    result = run(tool_store.get_cabinet_item_summary(str(item["_id"]), str(ME)))

    assert "**Status:** RECALLED" in result


def test_medicine_cannot_link_another_users_prescription(db):
    mine = db.prescriptions.add(userId=ME, label="mine")["_id"]
    theirs = db.prescriptions.add(userId=OTHER, label="theirs")["_id"]

    run(
        tool_store.add_medicine_to_cabinet(
            str(ME),
            "Aspirin",
            "Acme",
            "2030-01-01",
            prescription_ids=[str(mine), str(theirs)],
        )
    )

    assert db.cabinet_items.docs[0]["prescriptionIds"] == [mine]

    item_id = str(db.cabinet_items.docs[0]["_id"])
    updates = {"prescriptionIds": [str(theirs), str(mine)]}
    run(tool_store.update_cabinet_item(item_id, str(ME), updates))
    assert db.cabinet_items.docs[0]["prescriptionIds"] == [mine]
