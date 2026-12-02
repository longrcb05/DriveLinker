import os

# Tắt Gradio SSR để tránh Node.js SSR server chiếm cổng 7860 trên Hugging Face Spaces
os.environ["GRADIO_SSR_MODE"] = "false"
os.environ.setdefault("YOLO_CONFIG_DIR", "/tmp/ultralytics")
os.environ.setdefault("MPLCONFIGDIR", "/tmp/matplotlib")

# Import spaces sớm để tương thích Hugging Face ZeroGPU (fallback khi chạy CPU/local)
try:
    import spaces
except ImportError:
    class _LocalSpaces:
        @staticmethod
        def GPU(fn=None, *args, **kwargs):
            if callable(fn):
                return fn
            return lambda f: f

    spaces = _LocalSpaces()

import asyncio
import uuid
from datetime import datetime, timezone

import cv2
import gradio as gr
import numpy as np
import requests
from fastapi import Query

# Tái sử dụng 100% engine đồng bộ từ api_server.py (YOLO best.pt + MediaPipe + FatigueManager + Peak Frame)
import api_server
from api_server import (
    BACKEND_API_URL,
    DEFAULT_DEVICE_CODE,
    IOT_API_KEY,
    app as api_app,
    health_check,
    process_frame_bytes,
    sessions,
)


def test_backend_connection(device_code: str = "") -> dict:
    """Kiểm tra nhanh kết nối từ Hugging Face Space sang Render Backend (/api/iot/ai-results)."""
    code = (device_code or DEFAULT_DEVICE_CODE or "PI-001").strip().upper()
    if not BACKEND_API_URL or not IOT_API_KEY:
        return {
            "ok": False,
            "backendUrl": BACKEND_API_URL,
            "deviceCode": code,
            "error": "Thiếu BACKEND_API_URL hoặc IOT_API_KEY trong Hugging Face Space Secrets.",
        }

    url = f"{BACKEND_API_URL}/api/iot/ai-results"
    headers = {
        "Content-Type": "application/json",
        "X-Device-Code": code,
        "X-Device-Token": IOT_API_KEY,
        "x-api-key": IOT_API_KEY,
    }
    payload = {
        "eventId": f"HF-PING-{uuid.uuid4().hex[:12]}",
        "drowsinessScore": 0,
        "eyeStatus": "OPEN",
        "headPoseStatus": "NORMAL",
        "alertLevel": "SAFE",
        "occurredAt": datetime.now(timezone.utc).isoformat(),
    }
    try:
        resp = requests.post(url, json=payload, headers=headers, timeout=10.0)
        return {
            "ok": resp.status_code < 400,
            "statusCode": resp.status_code,
            "backendUrl": url,
            "deviceCode": code,
            "response": resp.text[:400],
        }
    except Exception as exc:
        return {
            "ok": False,
            "backendUrl": url,
            "deviceCode": code,
            "error": str(exc),
        }


@api_app.post("/api/test-backend")
async def test_backend_http(deviceCode: str = Query(default=DEFAULT_DEVICE_CODE)):
    return await asyncio.to_thread(test_backend_connection, deviceCode)


@spaces.GPU
def check_gpu_status() -> str:
    """Kiểm tra nhanh trạng thái engine AI (tương thích ZeroGPU)."""
    h = health_check()
    return (
        f"DriveLinker Edge AI (Cloud 100% Parity) | "
        f"YOLO: {h.get('yolo_model')} | "
        f"FaceLandmarker: {h.get('face_landmarker_loaded')} | "
        f"Backend Sync: {h.get('backend_configured')} | "
        f"Active Sessions: {h.get('active_sessions')}"
    )


def test_image_gradio(image_rgb: np.ndarray | None) -> dict:
    """Chẩn đoán trực tiếp 1 khung hình trên giao diện Gradio bằng đúng engine api_server."""
    if image_rgb is None:
        return {
            **health_check(),
            "message": "Tải ảnh khuôn mặt lên để test đầy đủ YOLO + MediaPipe FaceLandmarker + FatigueManager.",
        }

    bgr = cv2.cvtColor(image_rgb, cv2.COLOR_RGB2BGR)
    ok, buf = cv2.imencode(".jpg", bgr)
    if not ok:
        return {"status": "error", "error": "Không thể mã hóa ảnh JPEG"}

    return process_frame_bytes(
        buf.tobytes(),
        session_id="gradio-test-ui",
        plate="TEST-UI",
        device_code=DEFAULT_DEVICE_CODE or "GRADIO-UI",
    )


# Gỡ route HTML "/" mặc định của api_server để mount giao diện Gradio chẩn đoán tại "/"
api_app.router.routes = [
    r for r in api_app.router.routes if getattr(r, "path", None) != "/"
]

with gr.Blocks(title="DriveLinker Edge AI — Cloud Engine") as demo:
    gr.Markdown("# DriveLinker Edge AI — Cloud Engine (Đồng bộ 100% Localhost)")
    gr.Markdown(
        "- **WebSocket Realtime:** `/ws/detect` (hỗ trợ binary JPEG + lệnh JSON `gps` / `reset`)\n"
        "- **HTTP Frame Analysis:** `/api/analyze-frame`\n"
        "- **Session Reset:** `/api/session/reset`\n"
        "- **Audio Assets:** `/sounds/am_thanh_canh_bao.wav`, `/sounds/nhac_nho_tap_trung.mp3`, `/sounds/canh_bao_mat_mat.mp3`\n"
        "- **Health Check:** `/health`"
    )

    with gr.Row():
        status_btn = gr.Button("Kiểm tra trạng thái Engine AI")
        status_out = gr.Textbox(label="Trạng thái", interactive=False)
    status_btn.click(fn=check_gpu_status, inputs=[], outputs=status_out)

    with gr.Row():
        test_img = gr.Image(type="numpy", label="Test nhận diện khuôn mặt (YOLO + MediaPipe)")
        test_out = gr.JSON(label="Kết quả phân tích AI chuẩn Localhost")
    test_btn = gr.Button("Phân tích ảnh")
    test_btn.click(fn=test_image_gradio, inputs=test_img, outputs=test_out)

    with gr.Row():
        backend_device_in = gr.Textbox(
            value=DEFAULT_DEVICE_CODE or "PI-001",
            label="Device Code test Backend",
        )
        backend_test_out = gr.JSON(label="Kết quả test kết nối Backend Render")
    backend_test_btn = gr.Button("Test kết nối Backend Render (/api/iot/ai-results)")
    backend_test_btn.click(fn=test_backend_connection, inputs=backend_device_in, outputs=backend_test_out)

app = gr.mount_gradio_app(api_app, demo, path="/", ssr_mode=False)

if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("GRADIO_SERVER_PORT", os.environ.get("PORT", 7860)))
    uvicorn.run(app, host="0.0.0.0", port=port)
