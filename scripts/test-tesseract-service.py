#!/usr/bin/env python3
"""Fast, dependency-light tests for the ONE Tesseract service language gate."""
import importlib.util
from pathlib import Path

module_path = Path(__file__).resolve().parents[1] / "deploy" / "tesseract-ocr" / "ocr_service.py"
spec = importlib.util.spec_from_file_location("one_ocr_service", module_path)
service = importlib.util.module_from_spec(spec)
spec.loader.exec_module(service)


def check(name, condition):
    if not condition:
        raise SystemExit(f"FAIL {name}")
    print(f"PASS {name}")


check("Arabic installed", service.language_is_available("ara", {"ara", "eng"}))
check("English installed", service.language_is_available("eng", {"ara", "eng"}))
check("Chinese missing fails closed", not service.language_is_available("chi_sim", {"ara", "eng"}))
check("Chinese installed", service.language_is_available("chi_sim", {"ara", "eng", "chi_sim"}))
check("Arabic-English requires both packs", service.language_is_available("ara+eng", {"ara", "eng"}))
check("compound language missing one pack", not service.language_is_available("ara+eng", {"ara"}))
check("unknown language fails closed", not service.language_is_available("fra", {"ara", "eng"}))
print("7 passed, 0 failed")
