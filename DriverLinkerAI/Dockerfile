FROM python:3.10-slim

# Cài thư viện hệ thống cho OpenCV, Pillow (chữ tiếng Việt có dấu) và xử lý ảnh
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libegl1 \
    libgles2 \
    libglib2.0-0 \
    libsm6 \
    libxext6 \
    libxrender1 \
    fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

# Tạo user chuẩn của Hugging Face Spaces (UID 1000) và thư mục tạm ghi được
RUN useradd -m -u 1000 user \
    && mkdir -p /app /tmp/dl_cloud_sessions /tmp/matplotlib /tmp/ultralytics \
    && chown -R user:user /app /tmp/dl_cloud_sessions /tmp/matplotlib /tmp/ultralytics

USER user
ENV HOME=/home/user \
    PATH="/home/user/.local/bin:$PATH" \
    MPLCONFIGDIR=/tmp/matplotlib \
    YOLO_CONFIG_DIR=/tmp/ultralytics \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY --chown=user requirements-cloud.txt .
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements-cloud.txt

# Copy toàn bộ source AI, trọng số model (best.pt, yolov8n.pt, face_landmarker.task) và 3 file âm thanh thật
COPY --chown=user . .

EXPOSE 7860

CMD ["uvicorn", "api_server:app", "--host", "0.0.0.0", "--port", "7860"]
