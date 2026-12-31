import asyncio

import pytest
from bson import ObjectId

import main
from models import ParseDocumentRequest
from tools import Tools
from utils import file_reader
from utils.file_reader import DocumentError, fetch_and_parse, resolve_object_key

OWNER = str(ObjectId())
OTHER = str(ObjectId())


class FakeS3:
    def __init__(self, data=b"dosage: one a day", error=None):
        self.data, self.error, self.calls = data, error, []

    def download_file(self, bucket, key, path):
        self.calls.append((bucket, key))
        if self.error:
            raise self.error
        with open(path, "wb") as f:
            f.write(self.data)


@pytest.fixture
def s3(monkeypatch, tmp_path):
    fake = FakeS3()
    monkeypatch.setattr(file_reader, "_get_s3_client", lambda: fake)
    # Downloads go three levels above the module file; keep that inside tmp_path.
    monkeypatch.setattr(file_reader, "__file__", str(tmp_path / "a" / "utils" / "f.py"))
    file_reader._document_cache.clear()
    return fake


@pytest.mark.parametrize(
    "template",
    [
        "/api/media/customer-uploads/{}/a.txt",
        "customer-uploads/{}/a.txt",
        "s3://chaintrust/customer-uploads/{}/a.txt",
        "http://localhost:9000/chaintrust/customer-uploads/{}/a.txt",
    ],
)
def test_own_upload_urls_are_accepted(template):
    assert resolve_object_key(template.format(OWNER), OWNER) == (
        f"customer-uploads/{OWNER}/a.txt"
    )


@pytest.mark.parametrize(
    "url",
    [
        f"/api/media/customer-uploads/{OTHER}/a.txt",
        "/api/media/products/a.png",
        f"s3://elsewhere/customer-uploads/{OWNER}/a.txt",
        f"http://localhost:9000/elsewhere/customer-uploads/{OWNER}/a.txt",
        f"/api/media/customer-uploads/{OWNER}/../{OTHER}/a.txt",
        f"customer-uploads/{OWNER}",
    ],
)
def test_other_keys_and_buckets_are_rejected(s3, url):
    with pytest.raises(DocumentError):
        asyncio.run(fetch_and_parse(url, "a.txt", OWNER))
    assert s3.calls == []


def test_stored_content_of_another_user_is_not_reused(db, s3):
    url = f"/api/media/customer-uploads/{OWNER}/a.txt"
    db.prescriptions.add(
        url=url, userId=ObjectId(OTHER), status="completed", content="someone else"
    )
    assert asyncio.run(fetch_and_parse(url, "a.txt", OWNER)) == "dosage: one a day"


@pytest.mark.parametrize(
    "data,error,name",
    [
        (b"", OSError("unreachable"), "a.txt"),
        (b"not a pdf", None, "a.pdf"),
        (b"not an image", None, "a.png"),
    ],
)
def test_failed_extraction_is_saved_as_failed(db, s3, data, error, name):
    s3.data, s3.error = data, error
    record = db.prescriptions.add(
        url=f"/api/media/customer-uploads/{OWNER}/{name}",
        userId=ObjectId(OWNER),
        status="pending",
    )
    request = ParseDocumentRequest(
        url=record["url"], display_name=name, prescription_id=str(record["_id"])
    )

    asyncio.run(main.run_document_extraction(request))

    assert db.prescriptions.docs[0]["status"] == "failed"


def test_parse_reads_the_stored_file_not_the_requested_one(db, s3):
    record = db.prescriptions.add(
        url=f"/api/media/customer-uploads/{OWNER}/a.txt",
        userId=ObjectId(OWNER),
        status="pending",
    )
    request = ParseDocumentRequest(
        url=f"/api/media/customer-uploads/{OTHER}/secret.txt",
        display_name="a.txt",
        prescription_id=str(record["_id"]),
    )

    asyncio.run(main.run_document_extraction(request))

    assert s3.calls == [("chaintrust", f"customer-uploads/{OWNER}/a.txt")]
    assert db.prescriptions.docs[0]["status"] == "completed"


def test_read_prescription_reports_an_unreadable_document(db, s3):
    db.prescriptions.add(
        url=f"/api/media/customer-uploads/{OTHER}/a.txt",
        userId=ObjectId(OWNER),
        label="a.txt",
        status="failed",
        content="Error: earlier failure",
    )

    result = asyncio.run(Tools(OWNER).read_prescription(1))

    assert result.startswith("STATUS: ERROR")
    assert "earlier failure" not in result
