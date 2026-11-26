#  main.py
#    - Chức năng: Điểm neo điều phối toàn bộ vòng lặp của hệ thống.
#    - Ý nghĩa: Khởi tạo Camera, nạp mô hình AI (YOLOv8, MediaPipe), hệ thống âm 
#      thanh (Pygame). Nó liên tục đọc khung hình, luân chuyển dữ liệu qua lại giữa 
#      các file trên và vẽ kết quả (Render UI) lên màn hình giám sát.

# pyrefly: ignore[missing-import]
import cv2
import time
import os
# pyrefly: ignore[missing-import]
from ultralytics import YOLO
# pyrefly: ignore[missing-import]
import mediapipe as mp
# pyrefly: ignore[missing-import]
from mediapipe.tasks import python
# pyrefly: ignore[missing-import]
from mediapipe.tasks.python import vision

# Import các thành phần từ các file đã chia nhỏ
from config import Config
from fatigue_manager import FatigueManager
from utils import calculate_ear, calculate_mar, calculate_head_pitch

# ============================================================
# Thiết lập 3 thư mục phân loại bằng chứng theo mức cảnh báo
# ============================================================
EVIDENCE_DIR = "bang_chung"
EVIDENCE_DIR_VANG = getattr(Config, 'EVIDENCE_DIR_VANG', "bang_chung/CanhBaoVang")
EVIDENCE_DIR_CAM  = getattr(Config, 'EVIDENCE_DIR_CAM',  "bang_chung/CanhBaoCam")
EVIDENCE_DIR_DO   = getattr(Config, 'EVIDENCE_DIR_DO',   "bang_chung/CanhBaoDo")

for _d in [EVIDENCE_DIR, EVIDENCE_DIR_VANG, EVIDENCE_DIR_CAM, EVIDENCE_DIR_DO]:
    if not os.path.exists(_d):
        os.makedirs(_d)
        print(f"Đã tạo thư mục: {_d}")


def _chup_anh_bang_chung(frame, reason_text, warning_level, timestamp_str, display_time):
    """
    Chụp và lưu ảnh bằng chứng vào đúng thư mục theo mức cảnh báo.
    Overlay nhiều dòng thông tin để tránh mất chữ.

    warning_level: 'Warning' | 'Orange' | 'Danger'
    """
    # 1. Chọn thư mục đích theo mức cảnh báo
    if warning_level == "Warning":
        save_dir  = EVIDENCE_DIR_VANG
        level_lbl = "VANG"
        lbl_color = (0, 255, 255)   # Vàng (BGR)
    elif warning_level == "Orange":
        save_dir  = EVIDENCE_DIR_CAM
        level_lbl = "CAM"
        lbl_color = (0, 165, 255)   # Cam
    else:                            # Danger hoặc mặc định
        save_dir  = EVIDENCE_DIR_DO
        level_lbl = "DO"
        lbl_color = (0, 0, 255)     # Đỏ

    # 2. Lấy thông tin xe từ Config
    bien_so  = getattr(Config, 'BIEN_SO_XE', 'N/A')
    dinh_vi  = getattr(Config, 'DINH_VI',    'N/A')
    toc_do   = getattr(Config, 'TOC_DO',     'N/A')

    # 3. Danh sách các dòng chú thích sẽ in lên ảnh
    lines = [
        f"MUC CANH BAO : {level_lbl}",
        f"VI PHAM      : {reason_text}",
        f"THOI GIAN    : {display_time}",
        f"BIEN SO XE   : {bien_so}",
        f"TOC DO       : {toc_do}",
        f"DINH VI      : {dinh_vi}",
    ]

    # 4. Vẽ nền mờ phía trên để chữ luôn dễ đọc
    evidence_frame = frame.copy()
    font      = cv2.FONT_HERSHEY_SIMPLEX
    font_scale = 0.55
    thickness  = 1
    line_height = 24          # khoảng cách giữa các dòng (pixel)
    padding    = 8
    block_h    = line_height * len(lines) + padding * 2

    overlay = evidence_frame.copy()
    cv2.rectangle(overlay, (0, 0), (evidence_frame.shape[1], block_h), (0, 0, 0), -1)
    cv2.addWeighted(overlay, 0.55, evidence_frame, 0.45, 0, evidence_frame)

    # 5. In từng dòng lên ảnh
    for i, line in enumerate(lines):
        y = padding + line_height * i + 16
        # Dòng đầu (mức cảnh báo) dùng màu riêng; các dòng còn lại dùng trắng
        color = lbl_color if i == 0 else (255, 255, 255)
        cv2.putText(evidence_frame, line, (8, y), font, font_scale, color, thickness, cv2.LINE_AA)

    # 6. Lưu file
    safe_name = reason_text.replace(" ", "_").replace("/", "_").replace("(", "").replace(")", "").replace("|", "_")
    img_path  = os.path.join(save_dir, f"{level_lbl}_{safe_name}_{timestamp_str}.jpg")
    cv2.imwrite(img_path, evidence_frame)
    return img_path

# 3. main
if __name__ == "__main__":
    # khởi tạo âm thanh
    try:
        # pyrefly: ignore[missing-import]
        import pygame
        pygame.mixer.init()
        alert_sound = pygame.mixer.Sound('am_thanh_canh_bao.wav')
        
        # Nạp âm thanh cảnh báo mất khuôn mặt (lời thoại tiếng Việt tốc độ 1.5x)
        try:
            face_missing_sound = pygame.mixer.Sound('canh_bao_mat_mat.mp3')
        except Exception:
            face_missing_sound = None

        # Nạp âm thanh giọng nói nhắc nhở nhẹ nhàng khi Cảnh Báo Cam (5 lần vàng)
        try:
            orange_voice_file = getattr(Config, 'ORANGE_VOICE_FILE', getattr(Config, 'DROWSY_VOICE_FILE', 'nhac_nho_tap_trung.mp3'))
            drowsy_voice_sound = pygame.mixer.Sound(orange_voice_file)
        except Exception:
            drowsy_voice_sound = None

        HAS_PYGAME = True
    except (ImportError, FileNotFoundError):
        print("Cảnh báo: Không tìm thấy pygame hoặc file âm thanh.")
        HAS_PYGAME = False
        alert_sound = None
        face_missing_sound = None
        drowsy_voice_sound = None

    # khởi tạo mô hình AI
    model = YOLO('runs/detect/train/weights/best.pt')
    
    base_options = python.BaseOptions(model_asset_path='face_landmarker.task')
    options = vision.FaceLandmarkerOptions(
        base_options=base_options,
        num_faces=1,
        min_face_detection_confidence=Config.MIN_FACE_CONFIDENCE,
        min_face_presence_confidence=Config.MIN_FACE_CONFIDENCE,
        min_tracking_confidence=Config.MIN_LANDMARK_CONFIDENCE
    )
    face_landmarker = vision.FaceLandmarker.create_from_options(options)
    
    # khởi tạo bộ quản lý logic
    fatigue_manager = FatigueManager()
    is_alerting = False
    alert_start_time = 0
    alert_reason_type = "" # 'EMERGENCY', 'YAWN', 'GENERAL'
    last_alert_stop_time = 0
    last_evidence_time = 0
    last_evidence_reason = ""
    prev_status = "Normal"          # Theo dõi trạng thái khung hình trước để phát hiện chuyển cấp
    last_face_seen_time = time.time()
    is_face_missing_alerting = False
    last_face_missing_sound_time = 0
    face_was_lost = False

    print("Đang khởi động camera...Vui lòng chờ")
    cap = cv2.VideoCapture(Config.CAMERA_INDEX)
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, Config.FRAME_WIDTH)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, Config.FRAME_HEIGHT)
    cap.set(cv2.CAP_PROP_FPS, Config.TARGET_FPS)

    if not cap.isOpened():
        print("Không tìm thấy camera")
        
    # tạo cửa sổ hiển thị trước để tránh lỗi getWindowProperty
    cv2.namedWindow("DriveLinker Edge AI", cv2.WINDOW_NORMAL)

    # warmup: bỏ qua các frame rỗng đầu tiên khi camera chưa kịp khởi động
    print("Đang làm nóng camera...")
    for _ in range(10):
        cap.read()

    last_valid_frame_monotonic = time.monotonic()

    try:
        while cap.isOpened():
            ret, frame = cap.read()
            current_loop_time = time.time()
            now_mono = time.monotonic()

            if not ret:
                # Bug I-11: Đo timeout camera bằng thời gian thực tế time.monotonic()
                if now_mono - last_valid_frame_monotonic >= Config.CAMERA_TIMEOUT:
                    print(f"❌ Camera mất tín hiệu quá {Config.CAMERA_TIMEOUT}s, dừng chương trình.")
                    break
                continue
            last_valid_frame_monotonic = now_mono

            # Bug I-20: Tách riêng display_frame để vẽ UI, giữ frame gốc cho MediaPipe/YOLO
            display_frame = frame.copy()

            # 1. pipeline yolo
            results = model(frame, verbose=False)
            for r in results:
                for box in r.boxes:
                    x1, y1, x2, y2 = map(int, box.xyxy[0])
                    label = model.names[int(box.cls[0])]
                    # vẽ khung nhận diện lên màn hình hiển thị
                    cv2.rectangle(display_frame, (x1, y1), (x2, y2), (255, 0, 0), 2)
                    cv2.putText(display_frame, label, (x1, y1 - 10), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 0, 0), 2)

            # 2. pipeline mediaPipe và xử lý logic
            mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
            results_mp = face_landmarker.detect(mp_image)
            
            if results_mp.face_landmarks:
                landmarks = results_mp.face_landmarks[0]
                last_face_seen_time = current_loop_time

                # Nếu trước đó đang cảnh báo mất mặt -> dừng ngay giọng nói khi thấy lại mặt
                if is_face_missing_alerting:
                    if HAS_PYGAME and face_missing_sound:
                        face_missing_sound.stop()
                    is_face_missing_alerting = False

                # QUAN TRỌNG: KHÔNG ĐÓNG BĂNG XỬ LÝ KHI ĐANG CẢNH BÁO
                # Luôn cập nhật trạng thái mắt, miệng, đầu để phản hồi ngay khi tài xế mở mắt / hết ngáp
                if Config.ENABLE_EYE_DETECTION:
                    ear = calculate_ear(landmarks)
                    fatigue_manager.update_eyes(ear, current_loop_time)

                if Config.ENABLE_YAWN_DETECTION:
                    mar = calculate_mar(landmarks)
                    fatigue_manager.update_mouth(mar, current_loop_time)

                if Config.ENABLE_HEAD_DETECTION:
                    pitch_val = calculate_head_pitch(landmarks)
                    fatigue_manager.update_head(pitch_val, current_loop_time)

                # Giảm dần điểm khi lái xe an toàn tỉnh táo ổn định
                fatigue_manager.apply_decay(current_loop_time)

                # TỐI ƯU HÓA: Nếu trước đó mất mặt ngay sau cảnh báo đỏ (hoặc đang trong cảnh báo nguy hiểm),
                # khi thấy lại khuôn mặt ở trạng thái bình thường -> LẬP TỨC TRỞ VỀ TRẠNG THÁI BÌNH THƯỜNG
                if face_was_lost:
                    if fatigue_manager.is_driver_alert:
                        if getattr(fatigue_manager, 'red_alert_face_lost', False) or is_alerting:
                            if HAS_PYGAME:
                                if alert_sound:
                                    alert_sound.stop()
                                if drowsy_voice_sound:
                                    drowsy_voice_sound.stop()
                                if face_missing_sound:
                                    face_missing_sound.stop()
                            is_alerting = False
                            alert_reason_type = None
                            last_alert_stop_time = current_loop_time
                            fatigue_manager.red_alert_face_lost = False
                            fatigue_manager.score = 0
                            fatigue_manager.violation_reason = ""
                            fatigue_manager.reset_all_penalties(current_loop_time)
                            print("✅ [PHỤC HỒI NHANH] Đã nhận diện lại khuôn mặt ở trạng thái bình thường -> Lập tức trở về trạng thái bình thường (0đ)!")
                    face_was_lost = False

            else:
                face_was_lost = True
                # Bug I-01: Mất dấu khuôn mặt -> ngắt ngay các bộ đếm nhắm mắt/ngáp
                fatigue_manager.on_face_lost(current_loop_time)
                missing_duration = current_loop_time - last_face_seen_time
                if Config.ALERT_ON_FACE_MISSING:
                    if missing_duration >= Config.FACE_MISSING_TIME:
                        cv2.putText(display_frame, f"KHONG THAY KHUON MAT! ({missing_duration:.1f}s)", (20, 160),
                                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 165, 255), 2)
                        
                        # Phát cảnh báo giọng nói (tốc độ 1.5x): "Camera không thấy khuôn mặt! Camera không thấy khuôn mặt!"
                        if HAS_PYGAME and face_missing_sound:
                            if not is_face_missing_alerting or (current_loop_time - last_face_missing_sound_time >= 4.5):
                                face_missing_sound.play()
                                is_face_missing_alerting = True
                                last_face_missing_sound_time = current_loop_time
                                print("📢 CẢNH BÁO GIỌNG NÓI (1.5x): Camera không thấy khuôn mặt!")

            # 3. Lấy kết quả và quản lý cảnh báo nhạy bén (Responsive Alerting)
            status, color, should_alert, violation_reason = fatigue_manager.get_status(current_loop_time)

            if is_alerting:
                alert_elapsed = current_loop_time - alert_start_time

                # QUY TẮC ƯU TIÊN TUYỆT ĐỐI: Bất kể đang có cảnh báo gì (ngáp, giọng nói nhắc nhở, v.v.),
                # nếu phát hiện nguy hiểm khẩn cấp (Ngủ gật >= 1.5s hoặc Gục đầu nhắm mắt >= 0.7s) -> LẬP TỨC hú còi khẩn cấp!
                if fatigue_manager.is_active_hazard and alert_reason_type != "EMERGENCY":
                    if HAS_PYGAME:
                        if drowsy_voice_sound:
                            drowsy_voice_sound.stop()
                        if alert_sound:
                            alert_sound.stop()
                            alert_sound.play(-1)
                    alert_reason_type = "EMERGENCY"
                    alert_start_time = current_loop_time
                    print("🚨 [NÂNG CẤP KHẨN CẤP] Phát hiện Ngủ gật / Gục đầu -> Ưu tiên còi hú báo động đỏ liên tục!")

                # --- ĐIỀU KIỆN 1: TỰ ĐỘNG TẮT CÒI / GIỌNG NÓI KHI GIẢI TỎA NGUY HIỂM ---
                dismiss_alert = False
                
                # Nếu là cảnh báo ngáp: tài xế đã ngậm miệng lại hoặc còi đã kêu đủ 1.5s
                if alert_reason_type == "YAWN":
                    if (not fatigue_manager.is_yawning) or (alert_elapsed >= Config.YAWN_ALERT_DURATION):
                        dismiss_alert = True
                
                # Nếu là Cảnh Báo Cam (giọng nói nhắc nhở): kết thúc khi đọc xong giọng nói -> RESET TOÀN BỘ ĐIỂM PHẠT VÀ BIẾN ĐẾM VÀNG
                elif alert_reason_type == "ORANGE_VOICE":
                    voice_dur = getattr(Config, 'ORANGE_VOICE_DURATION', getattr(Config, 'DROWSY_VOICE_DURATION', 6.3))
                    if alert_elapsed >= voice_dur or (not fatigue_manager.is_orange_alert and not fatigue_manager.is_active_hazard):
                        dismiss_alert = True
                        # Sau khi kết thúc giọng nói: reset lại toàn bộ điểm phạt và biến đếm vàng về 0
                        fatigue_manager.reset_all_penalties(current_loop_time)
                        print("✅ [CẢNH BÁO CAM] Đã kết thúc giọng nói nhắc nhở -> Reset toàn bộ điểm phạt và biến đếm vàng về 0!")

                # Nếu là giọng nói nhắc nhở sau cảnh báo đỏ (POST_RED_VOICE):
                elif alert_reason_type == "POST_RED_VOICE":
                    if fatigue_manager.is_active_hazard:
                        # Nếu tài xế buồn ngủ lại -> lập tức ngắt giọng nói, hú còi khẩn cấp
                        if HAS_PYGAME and drowsy_voice_sound:
                            drowsy_voice_sound.stop()
                        alert_reason_type = "EMERGENCY"
                        alert_start_time = current_loop_time
                        if HAS_PYGAME and alert_sound:
                            alert_sound.play(-1)
                    else:
                        voice_dur = getattr(Config, 'ORANGE_VOICE_DURATION', getattr(Config, 'DROWSY_VOICE_DURATION', 6.3))
                        if alert_elapsed >= voice_dur:
                            dismiss_alert = True
                            fatigue_manager.reset_all_penalties(current_loop_time)
                            print("✅ [HẬU CẢNH BÁO ĐỎ] Đã kết thúc giọng nói nhắc nhở -> Reset toàn bộ điểm phạt và biến đếm vàng về 0!")

                # Nếu là Cảnh Báo Đỏ khẩn cấp (ngủ gật / gục đầu):
                elif alert_reason_type == "EMERGENCY":
                    # Tài xế đã tỉnh táo (mở mắt, ngẩng đầu) HOẶC còi đã kêu đủ thời gian tối đa (3s)
                    siren_dismiss = (not fatigue_manager.is_active_hazard and not fatigue_manager.is_yawning and status != "Danger") or (alert_elapsed >= Config.ALERT_MAX_DURATION)
                    if siren_dismiss:
                        # 1. Cơ chế TẮT CÒI VẪN GIỮ NGUYÊN: tắt còi ngay lập tức khi mở mắt/ngẩng đầu
                        if HAS_PYGAME and alert_sound:
                            alert_sound.stop()
                        print("✅ Còi hú báo động đỏ đã dừng (Tài xế đã mở mắt / ngẩng đầu).")

                        # 2. Nếu phục hồi sau khi mất mặt, tuyệt đối không phát giọng nói nhắc nhở mà kết thúc ngay
                        if getattr(fatigue_manager, 'red_alert_face_lost', False) or face_was_lost:
                            dismiss_alert = True
                            fatigue_manager.red_alert_face_lost = False
                            fatigue_manager.reset_all_penalties(current_loop_time)
                            print("✅ [PHỤC HỒI NHANH] Trở về trạng thái bình thường ngay lập tức (không phát giọng nói nhắc nhở)!")
                        # Trường hợp bình thường (vừa tỉnh dậy không bị mất mặt): phát giọng nói nhẹ nhàng nhắc nhở
                        elif not fatigue_manager.is_active_hazard and HAS_PYGAME and drowsy_voice_sound:
                            alert_reason_type = "POST_RED_VOICE"
                            alert_start_time = current_loop_time
                            drowsy_voice_sound.play(0)
                            print("📢 [HẬU CẢNH BÁO ĐỎ] Bổ sung giọng nói nhắc nhở nhẹ nhàng: 'Bạn có dấu hiệu mệt mỏi rồi, tỉnh táo lên nhé!'")
                        else:
                            dismiss_alert = True
                            fatigue_manager.reset_all_penalties(current_loop_time)
                            print("✅ [HẬU CẢNH BÁO ĐỎ] Hoàn tất cảnh báo đỏ -> Reset toàn bộ điểm phạt và biến đếm vàng về 0!")
                
                # Trường hợp thông thường nếu không còn ở mức Danger / Orange
                elif not should_alert:
                    dismiss_alert = True

                if dismiss_alert:
                    if HAS_PYGAME:
                        if alert_sound:
                            alert_sound.stop()
                        if drowsy_voice_sound:
                            drowsy_voice_sound.stop()
                    is_alerting = False
                    last_alert_stop_time = current_loop_time
                    print("✅ Cảnh báo âm thanh đã dừng (Tài xế đã mở mắt / ngậm miệng / ngẩng đầu).")

            else:
                # --- ĐIỀU KIỆN 2: BẮT ĐẦU CẢNH BÁO MỚI ---
                # Nguy cấp (ngủ gật >= 1.5s, gục đầu >= 0.7s) hoặc Cam (do 5 cảnh báo vàng): BÁO ĐỘNG NGAY
                is_emergency_event = fatigue_manager.is_active_hazard or (status in ["Danger", "Orange"])
                can_alert = is_emergency_event or (current_loop_time - last_alert_stop_time >= Config.ALERT_COOLDOWN)
                if should_alert and can_alert:
                    is_alerting = True
                    alert_start_time = current_loop_time

                    # 1. CẢNH BÁO CAM (5 cảnh báo vàng) -> Đọc giọng nói nhắc nhở nhẹ nhàng
                    if status == "Orange" or fatigue_manager.is_orange_alert:
                        alert_reason_type = "ORANGE_VOICE"
                        if HAS_PYGAME and drowsy_voice_sound:
                            drowsy_voice_sound.play(0)
                            print("📢 [CẢNH BÁO CAM] Phát giọng nói nhắc nhở: 'Bạn có dấu hiệu mệt mỏi rồi, tỉnh táo lên nhé!'")
                        elif HAS_PYGAME and alert_sound:
                            alert_sound.play(-1) # Fallback nếu không có file mp3

                    # 2. CẢNH BÁO ĐỎ (ngủ gật / gục đầu trực tiếp) -> Còi hú báo động khẩn cấp
                    elif fatigue_manager.is_active_hazard or status == "Danger":
                        alert_reason_type = "EMERGENCY"
                        if HAS_PYGAME and alert_sound:
                            alert_sound.play(-1)

                    elif fatigue_manager.is_yawning:
                        alert_reason_type = "YAWN"
                        # Ngáp thông thường: chỉ phát tiếng ngắn nhắc nhở (1 lần, hoặc tối đa 1.5s)
                        if HAS_PYGAME and alert_sound:
                            alert_sound.play(0)
                    else:
                        alert_reason_type = "GENERAL"
                        if HAS_PYGAME and alert_sound:
                            alert_sound.play(0)

            # === Chụp ảnh bằng chứng: CHỈ chụp đúng 1 lần tại thời điểm VI PHẠM ĐƯỢC XÁC NHẬN ===
            # Điều kiện: status vừa chuyển cấp lên Warning/Orange/Danger (không chụp lặp lại khi đang giữ trạng thái)
            status_just_escalated = (
                status in ("Warning", "Orange", "Danger") and
                status != prev_status and
                violation_reason
            )
            if status_just_escalated:
                timestamp_str = time.strftime("%Y%m%d_%H%M%S")
                display_time  = time.strftime("%d/%m/%Y %H:%M:%S")
                img_path = _chup_anh_bang_chung(
                    frame         = display_frame,
                    reason_text   = violation_reason,
                    warning_level = status,
                    timestamp_str = timestamp_str,
                    display_time  = display_time,
                )
                last_evidence_reason = violation_reason
                last_evidence_time   = current_loop_time
                print(f"📸 ĐÃ CHỤP ẢNH BẰNG CHỨNG [{status}] [{violation_reason}]: {img_path}")

            # Lưu lại trạng thái hiện tại để so sánh frame tiếp theo
            prev_status = status

            # 4. Vẽ thông số điểm và trạng thái lên display_frame
            cv2.putText(display_frame, f"Score: {fatigue_manager.score}/100", (20, 35), cv2.FONT_HERSHEY_SIMPLEX, 0.85, color, 2)
            cv2.putText(display_frame, f"State: {status}", (20, 65), cv2.FONT_HERSHEY_SIMPLEX, 0.85, color, 2)
            
            if violation_reason:
                cv2.putText(display_frame, f"Reason: {violation_reason}", (20, 95), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (0, 0, 255), 2)

            behaviors = fatigue_manager.get_all_behaviors(current_loop_time)

            # Hiển thị trạng thái thời gian thực của từng hành vi riêng biệt (Mắt, Miệng, Đầu)
            eye_txt = behaviors["eye_reason"] if behaviors["eye_reason"] else "Mat: Mo (Binh thuong)"
            mouth_txt = behaviors["mouth_reason"] if behaviors["mouth_reason"] else "Mieng: Ngam (Binh thuong)"
            head_txt = behaviors["head_reason"] if behaviors["head_reason"] else "Dau: Thang (Binh thuong)"

            cv2.putText(display_frame, f"Mat: {eye_txt}", (20, 125), cv2.FONT_HERSHEY_SIMPLEX, 0.55, 
                        (0, 0, 255) if behaviors["is_sleeping"] else ((0, 165, 255) if behaviors["is_eye_closed"] else (0, 255, 0)), 1)
            cv2.putText(display_frame, f"Mieng: {mouth_txt}", (20, 145), cv2.FONT_HERSHEY_SIMPLEX, 0.55, 
                        (0, 165, 255) if (behaviors["is_yawning"] or behaviors["is_deep_yawn"]) else (0, 255, 0), 1)
            cv2.putText(display_frame, f"Dau: {head_txt}", (20, 165), cv2.FONT_HERSHEY_SIMPLEX, 0.55, 
                        (0, 0, 255) if behaviors["is_active_head_drop"] else ((0, 165, 255) if behaviors["is_head_dropped"] else (0, 255, 0)), 1)

            # Hiển thị bộ đếm tất cả hành vi vi phạm tích lũy
            cnt_str = f"Dem vi pham: Ngu gat: {behaviors['microsleep_count']} | Ngap: {behaviors['light_yawn_count'] + behaviors['deep_yawn_count']} | Chop mat cham: {behaviors['slow_blink_count']} | Guc dau: {behaviors['head_drop_count']} | Vang: {behaviors['yellow_count']}/5"
            cv2.putText(display_frame, cnt_str, (20, 190), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1)

            # Hiển thị số liệu cảm biến thời gian thực (EAR, MAR, Pitch)
            ear_show = ear[2] if 'ear' in locals() and isinstance(ear, (tuple, list)) else (ear if 'ear' in locals() else 0.0)
            mar_show = mar if 'mar' in locals() else 0.0
            pitch_show = pitch_val if 'pitch_val' in locals() else 0.0
            cv2.putText(display_frame, f"EAR: {ear_show:.2f} | MAR: {mar_show:.2f} | Pitch: {pitch_show:.1f} deg", 
                        (20, 215), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 0), 1)

            current_time_str = time.strftime("%d/%m/%Y %H:%M:%S", time.localtime())
            cv2.putText(display_frame, current_time_str, (20, 235), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (200, 200, 200), 1)
            
            cv2.imshow("DriveLinker Edge AI", display_frame)

            # tắt hệ thống dứt điểm qua Q/ESC hoặc bấm nút X trên cửa sổ
            key = cv2.waitKey(1) & 0xFF
            if key == ord('q') or key == ord('Q') or key == 27 or cv2.getWindowProperty("DriveLinker Edge AI", cv2.WND_PROP_VISIBLE) == 0:
                break

    finally:
        # Bug I-12: Khối finally bảo đảm giải phóng mọi tài nguyên khi thoát
        print("Đang giải phóng tài nguyên...")
        if HAS_PYGAME:
            try:
                if alert_sound: alert_sound.stop()
                if face_missing_sound: face_missing_sound.stop()
                if drowsy_voice_sound: drowsy_voice_sound.stop()
                pygame.mixer.quit()
            except Exception:
                pass
        cap.release()
        cv2.destroyAllWindows()
        print("Đã đóng camera và dọn dẹp hệ thống an toàn.")