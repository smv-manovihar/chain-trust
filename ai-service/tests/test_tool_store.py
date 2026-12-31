import asyncio
import hashlib
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from bson import ObjectId

from store import chat_store
from tool_store import is_unit_suspicious, tool_store
from prompts import CUSTOMER_SYSTEM_PROMPT, MANUFACTURER_SYSTEM_PROMPT
from tools import DETAIL_GUIDES, PAGE_GUIDES, TUTORIALS_DIR, Tools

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


@pytest.mark.parametrize("route", ["/customer/cabinet", '"/customer/cabinet"', "customer/cabinet/"])
def test_step_text_quotes_the_route_once(route):
    message = run(Tools(str(ME)).get_tool_message("get_view_data", {"route": route}, "past"))
    assert message == 'Synchronized data for "/customer/cabinet".'


def test_step_text_quotes_search_words_but_not_times():
    tools = Tools(str(ME))
    search = run(tools.get_tool_message("search_products", {"query": "Aspirin"}, "past"))
    reminder = run(tools.get_tool_message("add_reminder", {"time": "08:00"}, "past"))
    assert search == 'Searched catalog for "Aspirin".'
    assert reminder == "Reminder set for medication at 08:00."


def test_quoted_route_reads_the_same_page_as_a_plain_one(db):
    tools = Tools(str(ME))
    quoted = run(tools.get_view_data('"/customer/cabinet"'))
    assert quoted == run(tools.get_view_data("/customer/cabinet"))


def guide(name=None, route="/customer/prescriptions", role="customer"):
    return run(Tools(str(ME), role=role, current_route=route).get_page_guide(name))


def test_every_page_and_guide_file_match():
    files = set(Tools._guide_files())
    assert files == set(PAGE_GUIDES.values()) | set(DETAIL_GUIDES.values())
    for route, filename in PAGE_GUIDES.items():
        assert f"Manual for {filename} loaded" in guide(route=route)
    for prefix, filename in DETAIL_GUIDES.items():
        assert f"Manual for {filename} loaded" in guide(route=f"{prefix}abc123")


@pytest.mark.parametrize(
    "name",
    [
        "customer-notifications.md",
        "customer-notifications",
        "Notifications",
        "customer_notifications",
        '"/customer/notifications"',
        "/customer/notifications?type=all",
    ],
)
def test_guide_is_found_by_file_name_short_name_or_route(name):
    assert "Manual for customer-notifications.md loaded" in guide(name)


def test_short_guide_name_follows_the_role():
    assert "Manual for manufacturer-settings.md loaded" in guide("settings", role="manufacturer")


@pytest.mark.parametrize("name", ["../.env", "../config.py", "..\\config.py", "/../config.py", "C:\\Windows\\win.ini", "nope"])
def test_guide_lookup_cannot_leave_its_folder(name):
    answer = guide(name)
    assert answer.startswith("STATUS: ERROR")
    assert "customer-notifications.md (page /customer/notifications)" in answer


def test_step_text_names_the_requested_guide():
    tools = Tools(str(ME), current_route="/customer/prescriptions")
    message = run(tools.get_tool_message("get_page_guide", {"guide_name": "notifications"}, "past"))
    assert message == 'Checked the page guide for "/customer/notifications".'


def test_a_looked_up_page_gets_its_button_when_the_answer_has_none():
    tools = Tools(str(ME), current_route="/customer/prescriptions")
    run(tools.get_page_guide())
    assert tools.missing_page_buttons("You are on Prescriptions.") == ""

    run(tools.get_page_guide("notifications"))
    button = "\n\n[Open Notifications](/customer/notifications)"
    assert tools.missing_page_buttons("Open the Notifications page.") == button
    for only_mentioned in (
        "Go to **/customer/notifications**",
        "The [Notifications](/customer/notifications) page lists your alerts.",
    ):
        assert tools.missing_page_buttons(only_mentioned) == button
    for linked in (
        "Here: [action:navigate|href:/customer/notifications|label:Open]",
        "Here: [Open](/customer/notifications)",
        "Here: [Open](href:/customer/notifications)",
        "**Next step:** open [Notifications](/customer/notifications) and read the recall.",
    ):
        assert tools.missing_page_buttons(linked) == ""


def test_pages_with_an_id_or_shared_guides_get_no_button():
    tools = Tools(str(ME), current_route="/customer")
    run(tools.get_page_guide("/customer/cabinet/abc123"))
    run(tools.get_page_guide("/login"))
    assert tools.missing_page_buttons("Done.") == ""


# Names of notification types that guides explain, not tools
NOTIFICATION_TYPES = {"batch_recall", "medicine_expiry", "dose_reminder", "missed_dose", "low_stock"}


@pytest.mark.parametrize("role", ["customer", "manufacturer"])
def test_guides_and_prompts_only_promise_tools_that_exist(role):
    tools = {tool.name for tool in Tools(str(ME), role=role).get_tools()}
    prompt = CUSTOMER_SYSTEM_PROMPT if role == "customer" else MANUFACTURER_SYSTEM_PROMPT
    texts = {"prompt": prompt}
    for name in Tools._guide_files():
        if name.startswith(role):
            texts[name] = Path(TUTORIALS_DIR, name).read_text(encoding="utf-8")
    for source, text in texts.items():
        mentioned = set(re.findall(r"`([a-z]+(?:_[a-z]+)+)", text))
        assert mentioned - tools - NOTIFICATION_TYPES == set(), source
