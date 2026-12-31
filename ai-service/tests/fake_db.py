"""In-memory stand-in for the parts of Motor the service uses."""

import re

from bson import ObjectId


def _matches(doc: dict, query: dict) -> bool:
    for key, expected in query.items():
        if key == "$or":
            if not any(_matches(doc, q) for q in expected):
                return False
            continue
        present = key in doc
        value = doc.get(key)
        if isinstance(expected, dict) and any(k.startswith("$") for k in expected):
            for op, arg in expected.items():
                if op == "$options":
                    continue
                values = value if isinstance(value, list) else [value]
                if op == "$in":
                    ok = any(v in arg for v in values)
                elif op == "$ne":
                    ok = value != arg
                elif op == "$exists":
                    ok = present == arg
                elif op == "$regex":
                    pattern = getattr(arg, "pattern", arg)
                    ok = isinstance(value, str) and bool(
                        re.search(pattern, value, re.IGNORECASE)
                    )
                elif op == "$gt":
                    ok = value is not None and value > arg
                elif op == "$gte":
                    ok = value is not None and value >= arg
                elif op == "$lte":
                    ok = value is not None and value <= arg
                else:
                    raise NotImplementedError(op)
                if not ok:
                    return False
        elif value != expected:
            return False
    return True


class Cursor:
    def __init__(self, docs):
        self.docs = docs

    def sort(self, key, order=1):
        self.docs.sort(key=lambda d: str(d.get(key)), reverse=order == -1)
        return self

    def skip(self, n):
        self.docs = self.docs[n:]
        return self

    def limit(self, n):
        self.docs = self.docs[:n]
        return self

    async def to_list(self, length=None):
        return self.docs[:length]

    async def __aiter__(self):
        for doc in self.docs:
            yield doc


class Result:
    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)


class Collection:
    def __init__(self):
        self.docs = []

    def add(self, **doc):
        doc.setdefault("_id", ObjectId())
        self.docs.append(doc)
        return doc

    def _find(self, query):
        return [d for d in self.docs if _matches(d, query or {})]

    def find(self, query=None, projection=None, **_):
        return Cursor([dict(d) for d in self._find(query)])

    async def find_one(self, query=None, projection=None, **_):
        found = self._find(query)
        return dict(found[0]) if found else None

    async def count_documents(self, query):
        return len(self._find(query))

    async def insert_one(self, doc):
        doc.setdefault("_id", ObjectId())
        self.docs.append(doc)
        return Result(inserted_id=doc["_id"])

    async def update_one(self, query, update):
        found = self._find(query)[:1]
        for doc in found:
            doc.update(update.get("$set", {}))
        return Result(modified_count=len(found))

    async def delete_many(self, query):
        found = self._find(query)
        self.docs = [d for d in self.docs if d not in found]
        return Result(deleted_count=len(found))

    def aggregate(self, pipeline):
        docs = self._find(pipeline[0]["$match"])
        group = pipeline[1]["$group"]["_id"]
        rows = {}
        for doc in docs:
            if isinstance(group, dict):
                key = {name: doc.get(ref[1:]) for name, ref in group.items()}
            else:
                key = doc.get(group[1:])
            row = rows.setdefault(str(key), {"_id": key, "count": 0})
            row["count"] += 1
        return Cursor(list(rows.values()))


class FakeDB:
    def __init__(self):
        self.collections = {}

    def clear(self):
        self.collections.clear()

    def __getattr__(self, name):
        if name.startswith("_") or name == "collections":
            raise AttributeError(name)
        return self.collections.setdefault(name, Collection())

    def __getitem__(self, name):
        return getattr(self, name)
