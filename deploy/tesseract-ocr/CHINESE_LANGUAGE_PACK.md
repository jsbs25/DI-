# Simplified Chinese OCR language pack

The website-side OCR client now maps Chinese book metadata (`zh`, `zh-CN`, `zh-Hans`) to Tesseract `chi_sim`. The small VPS OCR service accepts `chi_sim` as an allowed language. Arabic and English mappings are unchanged.

## Important deployment prerequisite

The VPS must have the Simplified Chinese Tesseract traineddata package installed before Chinese OCR can succeed locally. On Debian/Ubuntu, install the package without removing the existing Arabic or English packs:

```bash
sudo apt-get update
sudo apt-get install -y tesseract-ocr-chi-sim
 tesseract --list-langs | grep -E '^(ara|eng|chi_sim)$'
```

Expected output includes `ara`, `eng`, and `chi_sim`. If the package is absent, the OCR service returns a normal failure and the website continues to fall back to its existing Vision OCR path; it must not display empty or fabricated text.

## Controlled rollout

1. Back up the currently deployed `/root/one-tesseract-ocr/ocr_service.py`.
2. Deploy the updated `ocr_service.py` from this directory.
3. Confirm the three language packs are listed.
4. Restart only `one-tesseract-ocr` during a planned maintenance window; do not restart the main One application for this change.
5. Check `GET http://127.0.0.1:8795/health` locally on the VPS.
6. Run real scanned Chinese, Arabic, and English page fixtures. Compare character error rate and confidence before enabling Chinese pre-OCR broadly.

The service remains serial with `OMP_THREAD_LIMIT=1`; do not increase worker concurrency on the 1 GB VPS. No VPS package installation or service restart is performed by this repository change.