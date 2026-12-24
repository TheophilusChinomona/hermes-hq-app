from collections import Counter
import unittest

import workflows


def shard(**cases):
    return {"results": cases, "selected": len(cases), "counts": dict(Counter(cases.values())),
            "issues": [], "api": 36,
            "sha256": {"app-debug.apk": "1" * 64, "app-debug-androidTest.apk": "2" * 64}}


class WorkflowMap(unittest.TestCase):
    matrix = [
        {"Area": "Chats", "Original workflow IDs": "C08-C10 M01", "Workflow count": "4"},
        {"Area": "Windows only", "Original workflow IDs": "M81", "Workflow count": "1"},
    ]
    delivery = [{"ID": key, "Scope": "Shared"} for key in ("C08", "C09", "C10", "M01")] + [
        {"ID": "M81", "Scope": "Windows"}
    ]

    def test_keeps_range_order_and_omits_only_the_windows_group(self):
        self.assertEqual(workflows.workflow_ids("C08-C10 M01"), ["C08", "C09", "C10", "M01"])
        self.assertEqual(workflows.mobile_areas(self.matrix, self.delivery), [("Chats", "C08-C10 M01")])

    def test_rejects_cross_category_reversed_or_empty_ranges(self):
        for ids in ("C01-M02", "C02-C01", "", "M1", "C12-C"):
            with self.subTest(ids=ids), self.assertRaises(ValueError):
                workflows.workflow_ids(ids)

    def test_preserving_the_totals_cannot_hide_an_omission_or_a_platform_swap(self):
        for chat, other in (("C08-C10 C09", "M81"), ("C08-C10 M81", "M01"), ("C08-C10 M01", "M82")):
            matrix = [dict(row, **{"Original workflow IDs": ids}) for row, ids in zip(self.matrix, (chat, other))]
            with self.subTest(ids=chat, other=other), self.assertRaises(ValueError):
                workflows.mobile_areas(matrix, self.delivery)

    def test_rejects_bad_counts_and_even_matching_duplicates(self):
        with self.assertRaises(ValueError):
            workflows.mobile_areas([dict(self.matrix[0], **{"Workflow count": "5"}), self.matrix[1]], self.delivery)
        with self.assertRaises(ValueError):
            workflows.mobile_areas(self.matrix * 2, self.delivery * 2)


class WorkflowResults(unittest.TestCase):
    groups = {"Chat": ["open", "send"], "Launch": ["open"]}

    def test_counts_a_method_once_even_if_it_covers_multiple_areas(self):
        result = workflows.audit(self.groups, [shard(open="passed"), shard(send="passed")])
        self.assertEqual(result["passed"], 2)
        self.assertEqual(result["areas"], {"Chat": 2, "Launch": 1})

    def test_a_retry_or_overlapping_shard_cannot_replace_a_failed_method(self):
        for status in ("failed", "passed"):
            with self.assertRaises(ValueError):
                workflows.audit(self.groups, [shard(open=status), shard(open="passed", send="passed")])

    def test_cannot_merge_other_builds_or_platforms(self):
        for key in ("app-debug.apk", "app-debug-androidTest.apk", "api"):
            later = shard(send="passed")
            if key == "api":
                later[key] = 35
            else:
                later["sha256"][key] = "a" * 64
            with self.assertRaises(ValueError):
                workflows.audit(self.groups, [shard(open="passed"), later])

    def test_keep_reduced_motion_evidence_separate(self):
        reduced = {**shard(open="passed"), "reducedMotion": True}
        with self.assertRaises(ValueError):
            workflows.audit(self.groups, [reduced, shard(send="passed")])
        combined = workflows.audit(self.groups, [reduced, {**shard(send="passed"), "reducedMotion": True}])
        self.assertTrue(combined["reducedMotion"])

    def test_require_exact_names_and_success(self):
        for report in (shard(open="passed"), shard(open="passed", close="passed"),
                       *(shard(open="passed", send=status) for status in
                         ("failed", "error", "skipped", "ignored", "unreported"))):
            with self.assertRaises(ValueError):
                workflows.audit(self.groups, [report])

    def test_runner_failures_and_partial_writes_count(self):
        for field, value in (("issues", ["unexpected exit"]), ("selected", 3), ("counts", {"passed": 1})):
            report = shard(open="passed", send="passed")
            report[field] = value
            with self.assertRaises(ValueError):
                workflows.audit(self.groups, [report])


if __name__ == "__main__":
    unittest.main()
