#!/usr/bin/env bash
#
# Provision InsightFace buffalo_l biometric model weights.
#
# buffalo_l (SCRFD det_10g + ArcFace w600k_r50) is licensed for NON-COMMERCIAL
# RESEARCH ONLY. The weights are ~325 MB and are deliberately NOT committed to
# this repository. Every developer and every deployment must run this script
# before the face-service will start.
#
# Usage:
#   ./scripts/fetch-buffalo-l-models.sh
#
# The script is idempotent: it exits 0 if the weights are already present.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODELS_DIR="${REPO_ROOT}/face-service/models/buffalo_l"

REQUIRED=("det_10g.onnx" "w600k_r50.onnx" "1k3d68.onnx")

echo "==> Target model directory: ${MODELS_DIR}"

missing=0
for f in "${REQUIRED[@]}"; do
  if [[ -f "${MODELS_DIR}/${f}" ]]; then
    echo "    present: ${f}"
  else
    echo "    MISSING: ${f}"
    missing=1
  fi
done

if [[ "${missing}" -eq 0 ]]; then
  echo "==> All required buffalo_l weights are present. Nothing to do."
  exit 0
fi

echo "==> buffalo_l weights are missing. Attempting automatic download..."
echo "    Source: https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_l.zip"
echo "    LICENCE NOTICE: InsightFace buffalo_l is restricted to non-commercial research use only."
echo

mkdir -p "${MODELS_DIR}"
ZIP_PATH="${REPO_ROOT}/face-service/models/buffalo_l.zip"

if [[ ! -f "${ZIP_PATH}" ]]; then
  if command -v curl >/dev/null 2>&1; then
    echo "==> Downloading buffalo_l.zip via curl..."
    curl -fSL "https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_l.zip" -o "${ZIP_PATH}"
  elif command -v wget >/dev/null 2>&1; then
    echo "==> Downloading buffalo_l.zip via wget..."
    wget -O "${ZIP_PATH}" "https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_l.zip"
  fi
fi

if [[ -f "${ZIP_PATH}" ]]; then
  echo "==> Extracting buffalo_l.zip..."
  unzip -o -q "${ZIP_PATH}" -d "${MODELS_DIR}"
  if [[ -d "${MODELS_DIR}/buffalo_l" ]]; then
    mv "${MODELS_DIR}/buffalo_l"/* "${MODELS_DIR}/" 2>/dev/null || true
    rmdir "${MODELS_DIR}/buffalo_l" 2>/dev/null || true
  fi
  for f in "${REQUIRED[@]}"; do
    if [[ -f "${MODELS_DIR}/${f}" ]]; then
      echo "    extracted: ${f}"
    else
      echo "    ERROR: ${f} still missing after extraction." >&2
      exit 1
    fi
  done
  echo "==> buffalo_l provisioning complete."
  exit 0
fi

echo "==> Automatic download failed or offline." >&2
echo "    Manually download buffalo_l.zip from:" >&2
echo "      https://github.com/deepinsight/insightface#arcfaceonnx" >&2
echo "    Place it at: ${ZIP_PATH}" >&2
echo "    Then re-run this script." >&2
exit 1
