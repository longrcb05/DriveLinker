# fatigue_manager.py (bộ não xử lý)
#    - Chức năng: Quản lý bộ nhớ trạng thái và tính toán điểm số buồn ngủ (0-100).
#    - Ý nghĩa: Đóng vai trò là "Bộ não". File này nhận số liệu từ `utils.py`, đối 
#      chiếu với luật lệ ở `config.py` để theo dõi hành vi theo thời gian (ví dụ: đếm
#      số lần ngáp, đo thời gian nhắm mắt liên tục). Từ đó chốt điểm số và xuất ra 
#      trạng thái cuối cùng (Normal, Tired, Warning, Danger).

import time
from config import Config
from canhbao import WarningLogger


# 2. quản lý trạng thái 
class FatigueManager:
    def __init__(self, warning_logger=None):
        self.score = 0
        self.violation_reason = "" # biến lưu trữ lý do vi phạm
        
        # mắt
        self.eye_closed_time = 0 # lưu lại thời gian tài xế nhắm mắt 
        self.is_eye_closed = False # đánh dấu trạng thái mắt: True là cả 2 mắt đang nhắm
        self.slow_blink_count = 0 # đếm số lần chớp mắt chậm liên tiếp 
        self.is_sleeping = False # cờ đánh dấu đang ngủ gật (nhắm mắt >= 1.5s)
        self.sleep_warning_logged = False # cờ ghi log cho sự kiện ngủ gật
        
        # miệng
        self.yawn_start_time = 0 # lưu lại thời gian khi tài xế há miệng to
        self.yawn_candidate_start = 0 # mốc thời gian bắt đầu vượt ngưỡng để lọc nhiễu
        self.is_yawning = False # đánh dấu đang trong một đợt ngáp hợp lệ (đã đủ 3s)
        self.yawn_alert_triggered = False # cờ chống lặp cảnh báo ngáp bất tận
        self.yawn_warning_logged = False # cờ đảm bảo chỉ ghi 1 lần cảnh báo vàng cho mỗi đợt ngáp
        self.confirmed_yawns = [] # danh sách timestamps các lần ngáp đã xác nhận trong 120s
        self.last_yawn_time = 0 # lưu lại mốc thời gian ngáp cuối cùng 

        # đầu
        self.head_drop_start_time = 0
        self.head_open_start_time = None
        self.head_closed_start_time = None
        self.is_head_dropped = False
        self.is_head_open_eyes = False
        self.is_head_closed_eyes = False
        self.is_active_head_drop = False
        self.head_drop_warning_logged = False # cờ ghi log cho sự kiện gục đầu nhắm mắt

        # Quản lý file cảnh báo
        if warning_logger is not None:
            self.warning_logger = warning_logger
        else:
            self.warning_logger = WarningLogger(
                log_file=Config.WARNING_LOG_FILE,
                text_log_file=Config.WARNING_TEXT_LOG_FILE
            )

        self.is_orange_alert = False # cờ đánh dấu trạng thái Cảnh Báo Cam do tích lũy 5 cảnh báo vàng
        self.orange_alert_start_time = 0.0 # mốc thời gian kích hoạt Cảnh Báo Cam (5 vàng -> cam 80đ)
        self.slow_blink_until = 0.0 # mốc thời gian giữ hiển thị cảnh báo vàng chớp mắt chậm

        # cơ chế giảm điểm (decay) thời gian thực
        now = time.time()
        self.last_safe_time = now
        self.last_decay_time = now

    @property
    def is_yellow_red_alert(self):
        """Thuộc tính tương thích ngược cho cờ cảnh báo tích lũy vàng."""
        return self.is_orange_alert

    @is_yellow_red_alert.setter
    def is_yellow_red_alert(self, value):
        self.is_orange_alert = value

    @property
    def yellow_red_alert_start_time(self):
        return self.orange_alert_start_time

    @yellow_red_alert_start_time.setter
    def yellow_red_alert_start_time(self, value):
        self.orange_alert_start_time = value

    @property
    def is_active_hazard(self):
        """Trả về True nếu ngay tại thời điểm này tài xế đang ngủ gật hoặc đang gục đầu nhắm mắt."""
        return self.is_sleeping or self.is_active_head_drop

    def _check_and_trigger_yellow_to_orange(self, current_time):
        """
        QUY TẮC:
        1. 5 cảnh báo vàng trong 10p tương đương CẢNH BÁO CAM (80/100 điểm) và phát giọng nói.
        2. Sau khi đạt 5 mức cảnh báo vàng thì sẽ reset biến đếm đó về 0.
        """
        threshold = getattr(Config, 'YELLOW_TO_ORANGE_COUNT', getattr(Config, 'YELLOW_TO_RED_COUNT', 5))
        count = self.warning_logger.count_yellow_warnings_in_window(
            window_seconds=Config.YELLOW_WARNING_WINDOW,
            current_time=current_time
        )
        if count >= threshold:
            self.is_orange_alert = True
            self.orange_alert_start_time = current_time
            self.score = getattr(Config, 'SCORE_ORANGE', 80)
            self.violation_reason = f"CANH BAO CAM (DAT {count} LAN VANG/10P)"

            # Ghi nhận cảnh báo cam vào file cảnh báo
            self.warning_logger.log_warning(
                warning_type="ORANGE",
                score=self.score,
                reason=self.violation_reason,
                timestamp=current_time
            )
            print(f"🟠 [CẢNH BÁO CAM] Đã đạt {count} mức cảnh báo vàng! Điểm: {self.score}/100. Phát giọng nói nhắc nhở buồn ngủ.")

            # Sau khi đạt 5 cảnh báo vàng: RESET BIẾN ĐẾM ĐÓ VỀ 0
            self.warning_logger.reset_yellow_counter(current_time)

    # Alias giữ tương thích ngược
    _check_and_trigger_yellow_to_red = _check_and_trigger_yellow_to_orange

    @property
    def is_driver_alert(self):
        """
        Trả về True nếu tài xế đang hoàn toàn tỉnh táo:
        - Mắt mở bình thường (không nhắm, không ngủ gật)
        - Miệng bình thường (không ngáp, không đang há miệng ngáp)
        - Đầu ở tư thế bình thường (không cúi, không gục đầu)
        - Không đang trong đợt cảnh báo cam do tích lũy 5 cảnh báo vàng
        """
        return (
            not self.is_eye_closed and
            not self.is_sleeping and
            not self.is_yawning and
            self.yawn_candidate_start == 0 and
            not self.is_head_dropped and
            not self.is_active_head_drop and
            not self.is_orange_alert
        )

    def _reset_score_if_alert(self):
        """QUY TẮC: Mỗi lần tỉnh táo thì sẽ lập tức trở về 0đ."""
        if self.is_driver_alert:
            self.score = 0

    def update_eyes(self, ear_data, current_time=None):
        """
        Nhận ear_data: tuple (ear_left, ear_right, ear_avg) hoặc float đơn lẻ.
        Hiển thị thời gian nhắm mắt từng 0.1s (VD: NHAM MAT (0.5s), NHAM MAT (1.2s)...).
        Đúng 1.5s kích hoạt ngay NGU GAT (1.5s) và hú còi.
        Khi mở mắt tỉnh táo: lập tức trở về 0đ.
        """
        if current_time is None:
            current_time = time.time()
        
        if isinstance(ear_data, (tuple, list)):
            ear_left, ear_right, ear_avg = ear_data[0], ear_data[1], ear_data[2]
        else:
            ear_left = ear_right = ear_avg = ear_data

        # QUY TẮC: CẢ HAI MẮT ĐỀU PHẢI NHẮM (< EAR_CLOSED)
        both_eyes_closed = (ear_left < Config.EAR_CLOSED) and (ear_right < Config.EAR_CLOSED)
        
        # trường hợp 1: cả hai mắt đang nhắm
        if both_eyes_closed:
            if not self.is_eye_closed:
                self.is_eye_closed = True
                self.eye_closed_time = current_time
                self.violation_reason = "NHAM MAT (0.0s)"
            else:
                duration = current_time - self.eye_closed_time
                # Hiển thị số giây nhắm mắt chạy liên tục theo thời gian thực
                if duration < Config.MICROSLEEP_TIME:
                    self.violation_reason = f"NHAM MAT ({duration:.1f}s)"
                else:
                    # Đúng 1.5s là kích hoạt báo động ngủ gật ngay lập tức
                    self.is_sleeping = True
                    self.score = 100
                    self.violation_reason = f"NGU GAT ({duration:.1f}s)"

                    if not self.sleep_warning_logged:
                        self.sleep_warning_logged = True
                        self.warning_logger.log_warning(
                            warning_type="RED",
                            score=100,
                            reason=self.violation_reason,
                            timestamp=current_time
                        )
                        print(f"🚨 [CẢNH BÁO ĐỎ] Phát hiện NGỦ GẬT ({duration:.1f}s)! Điểm: 100")
                    
        # trường hợp 2: có ít nhất một bên mắt mở (hoặc cả 2 mắt mở bình thường)
        else:
            if self.is_eye_closed:
                blink_duration = current_time - self.eye_closed_time
                self.is_eye_closed = False
                self.eye_closed_time = 0
                self.sleep_warning_logged = False
                
                # NẾU VỪA MỞ MẮT SAU KHI BỊ BÁO ĐỘNG NGỦ GẬT HOẶC GỤC ĐẦU NHẮM MẮT:
                if self.is_sleeping or self.is_active_head_drop:
                    self.is_sleeping = False
                    self.is_active_head_drop = False
                    self.is_yellow_red_alert = False
                    self.violation_reason = "DA MO MAT"
                    # Mở mắt tỉnh táo -> lập tức trở về 0đ
                    if not self.is_yawning:
                        self.score = 0
                    self._reset_score_if_alert()
                else:
                    self._evaluate_blink_speed(blink_duration, current_time)
            else:
                # Cả hai mắt đang mở bình thường
                if current_time >= self.slow_blink_until:
                    if self.violation_reason.startswith("CHOP MAT CHAM"):
                        self.violation_reason = ""
                    self._reset_score_if_alert()

    def _evaluate_blink_speed(self, duration, current_time=None):
        if current_time is None:
            current_time = time.time()

        # Chớp mắt bình thường: tài xế tỉnh táo -> lập tức trở về 0đ!
        if Config.NORMAL_BLINK_MIN_TIME <= duration <= Config.NORMAL_BLINK_MAX_TIME:
            self.slow_blink_count = 0
            self.slow_blink_until = 0.0
            self.violation_reason = ""
            self._reset_score_if_alert()
        elif Config.SLOW_BLINK_TIME <= duration < Config.MICROSLEEP_TIME:
            # QUY TẮC: Chớp mắt chậm tính là 60 điểm, tương đương Cảnh Báo Vàng!
            blink_score = getattr(Config, 'SCORE_SLOW_BLINK', 60)
            self.score = max(self.score, blink_score)
            self.slow_blink_count += 1
            self.slow_blink_until = current_time + 2.0 # Giữ trạng thái cảnh báo vàng trong 2 giây nếu không có vi phạm mới
            self.violation_reason = f"CHOP MAT CHAM ({duration:.2f}s)"

            # Ghi nhận cảnh báo vàng vào file cảnh báo
            self.warning_logger.log_warning(
                warning_type="YELLOW",
                score=self.score,
                reason=self.violation_reason,
                timestamp=current_time
            )
            print(f"⚠️ [Cảnh Báo Vàng] Đã ghi nhận CHỚP MẮT CHẬM ({duration:.2f}s) vào file cảnh báo. Điểm: {self.score}")

            # Kiểm tra: nếu đạt đủ 5 cảnh báo vàng -> kích hoạt Cảnh Báo Cam (80/100) và reset biến đếm
            self._check_and_trigger_yellow_to_orange(current_time)

    def update_mouth(self, mar, current_time=None):
        """
        Cơ chế ngáp: CHỈ CÒN NGÁP SÂU, KHÔNG CÒN NGÁP NHẸ (Đồng bộ theo Config).
        1. Khi ngáp ở mức MAR >= ngưỡng trong Config (ví dụ 0.70) trên thời gian Config (3s):
           xác nhận NGAP SAU và bị tính điểm (60đ - Cảnh báo vàng).
           Trong lúc há miệng chưa đủ thời gian: hiển thị DANG NGAP ({elapsed:.1f}s), chưa bị tính điểm phạt.
        2. Mỗi lần ngậm miệng tỉnh táo: lập tức trở về 0đ.
        3. Ghi nhận sự kiện cảnh báo vàng vào file cảnh báo để theo dõi giới hạn 10 phút.
        """
        if current_time is None:
            current_time = time.time()
        
        self.confirmed_yawns = [t for t in self.confirmed_yawns if (current_time - t) <= Config.YAWN_COUNT_WINDOW]

        # Đồng bộ các ngưỡng từ Config
        yawn_mar_threshold = getattr(Config, 'MAR_LIGHT_YAWN', getattr(Config, 'MAR_DEEP_YAWN', 0.70))
        yawn_time_threshold = getattr(Config, 'YAWN_CONFIRM_TIME', getattr(Config, 'DEEP_YAWN_TIME', 3.00))
        yawn_score_value = getattr(Config, 'SCORE_YAWN', getattr(Config, 'SCORE_LIGHT_YAWN', getattr(Config, 'SCORE_DEEP_YAWN', 60)))

        # Kiểm tra miệng mở ở mức ngáp sâu (MAR >= ngưỡng Config)
        if mar >= yawn_mar_threshold:
            if self.yawn_candidate_start == 0:
                self.yawn_candidate_start = current_time
            elapsed = current_time - self.yawn_candidate_start
            
            if elapsed < yawn_time_threshold:
                # Há miệng dưới thời gian quy định (ví dụ 3 giây): hiển thị tiến trình, CHƯA BỊ TÍNH ĐIỂM
                self.violation_reason = f"DANG NGAP ({elapsed:.1f}s)"
            else:
                # Ngáp sâu vượt ngưỡng thời gian: BỊ TÍNH ĐIỂM (NGÁP SÂU)
                self.is_yawning = True
                self.score = max(self.score, yawn_score_value)
                self.violation_reason = f"NGAP SAU ({elapsed:.1f}s)"

                # Ghi nhận cảnh báo vàng vào file cảnh báo (chỉ ghi 1 lần cho đợt ngáp này)
                if not self.yawn_warning_logged:
                    self.yawn_warning_logged = True
                    self.confirmed_yawns.append(current_time)
                    self.warning_logger.log_warning(
                        warning_type="YELLOW",
                        score=self.score,
                        reason=f"NGAP SAU ({elapsed:.1f}s)",
                        timestamp=current_time
                    )
                    print(f"⚠️ [Cảnh Báo Vàng] Đã ghi nhận NGÁP SÂU >= {yawn_mar_threshold} trên {yawn_time_threshold}s vào file cảnh báo. Điểm: {self.score}")

                    # Kiểm tra: nếu đạt đủ 5 cảnh báo vàng -> kích hoạt Cảnh Báo Cam (80/100) và reset biến đếm
                    self._check_and_trigger_yellow_to_orange(current_time)

        # Tài xế đã ngậm miệng lại (MAR < ngưỡng Config)
        else:
            was_yawning_event = self.is_yawning or (self.yawn_candidate_start > 0)
            self.is_yawning = False
            self.yawn_candidate_start = 0
            self.yawn_warning_logged = False
            if not self.is_orange_alert:
                self.is_yellow_red_alert = False

            if was_yawning_event:
                # Nếu không đang trong đợt Cảnh Báo Cam thì giải tỏa về 0đ (nếu đang Cam thì đợi đọc xong giọng nói)
                if not self.is_orange_alert:
                    self.violation_reason = ""
                    self._reset_score_if_alert()
            elif self.violation_reason.startswith("DANG NGAP"):
                self.violation_reason = ""
                self._reset_score_if_alert()

    def update_head(self, pitch_angle, current_time=None):
        if current_time is None:
            current_time = time.time()

        if pitch_angle > Config.HEAD_DROP_ANGLE:
            if not self.is_head_dropped:
                self.is_head_dropped = True
                self.head_drop_start_time = current_time

            if self.is_eye_closed:
                self.update_head_closed_eyes(current_time)
            else:
                self.update_head_open_eyes(current_time)
        else:
            was_head_dropped = (
                self.is_head_dropped or self.is_active_head_drop
            )

            self.head_drop_start_time = 0
            self.head_open_start_time = None
            self.head_closed_start_time = None

            self.is_head_dropped = False
            self.is_head_open_eyes = False
            self.is_head_closed_eyes = False
            self.is_active_head_drop = False

            if was_head_dropped:
                # Ngẩng đầu tỉnh táo: lập tức trở về 0đ
                self.head_drop_warning_logged = False
                self.violation_reason = ""
                if not self.is_sleeping and not self.is_yawning and not self.is_yellow_red_alert and current_time >= self.slow_blink_until:
                    self.score = 0
                self._reset_score_if_alert()

    def update_head_open_eyes(self, current_time=None):
        if current_time is None:
            current_time = time.time()

        if self.head_open_start_time is None:
            self.head_open_start_time = current_time

        self.head_closed_start_time = None

        self.is_head_open_eyes = True
        self.is_head_closed_eyes = False
        self.is_active_head_drop = False
        self.head_drop_warning_logged = False

        elapsed = current_time - self.head_open_start_time
        self.violation_reason = f"CUI DAU - MAT MO ({elapsed:.1f}s)"

        if not self.is_sleeping and not self.is_yawning and not self.is_yellow_red_alert and current_time >= self.slow_blink_until:
            self.score = min(self.score, 30)

    def update_head_closed_eyes(self, current_time=None):
        if current_time is None:
            current_time = time.time()

        if self.head_closed_start_time is None:
            self.head_closed_start_time = current_time

        self.head_open_start_time = None

        self.is_head_open_eyes = False
        self.is_head_closed_eyes = True

        elapsed = current_time - self.head_closed_start_time

        # QUY TẮC: Gục đầu nhắm mắt cùng lúc thì cảnh báo đỏ (score = 100, status = Danger, hú còi)
        if elapsed >= Config.HEAD_EYES_CLOSED_TIME:
            self.is_active_head_drop = True
            self.score = 100
            self.violation_reason = f"GUC DAU (NHAM MAT) ({elapsed:.1f}s)"

            if not self.head_drop_warning_logged:
                self.head_drop_warning_logged = True
                self.warning_logger.log_warning(
                    warning_type="RED",
                    score=100,          
                    reason=self.violation_reason,
                    timestamp=current_time
                )
                print(f"🚨 [CẢNH BÁO ĐỎ] Phát hiện GỤC ĐẦU NHẮM MẮT CÙNG LÚC ({elapsed:.1f}s)! Điểm: 100")
        else:
            self.is_active_head_drop = False
            if not self.is_sleeping:
                self.violation_reason = f"CUI DAU - NHAM MAT ({elapsed:.1f}s)"

    def on_face_lost(self, current_time=None):
        """Xử lý khi mất dấu khuôn mặt: ngắt ngay các bộ đếm nhắm mắt/ngáp/gục đầu."""
        self.eye_closed_time = 0
        self.is_eye_closed = False
        self.yawn_candidate_start = 0
        self.is_yawning = False
        self.yawn_warning_logged = False
        self.sleep_warning_logged = False
        self.head_drop_warning_logged = False
        self.is_yellow_red_alert = False
        self.yellow_red_alert_start_time = 0.0
        self.slow_blink_until = 0.0

        self.head_drop_start_time = 0
        self.head_open_start_time = None
        self.head_closed_start_time = None

        self.is_head_dropped = False
        self.is_head_open_eyes = False
        self.is_head_closed_eyes = False
        self.is_active_head_drop = False

    def apply_decay(self, current_time=None):
        """Mỗi lần tỉnh táo thì sẽ lập tức trở về 0đ."""
        if current_time is None:
            current_time = time.time()

        if self.is_driver_alert and current_time >= self.slow_blink_until:
            self.score = 0
            if self.violation_reason.startswith("DA ") or self.violation_reason.startswith("CHOP MAT CHAM"):
                self.violation_reason = ""

    def get_status(self, current_time=None):
        """
        Xác định trạng thái và cấp độ cảnh báo (ĐÚNG 4 MỨC DUY NHẤT: ĐỎ, CAM, VÀNG, XANH):
        QUY TẮC CỐT LÕI:
        1. ĐỎ (Danger): Điểm 100, Màu Đỏ (0, 0, 255) - Ngủ gật (>= 1.5s), gục đầu nhắm mắt (>= 0.7s) -> HÚ CÒI KHẨN CẤP.
        2. CAM (Orange): Điểm 80, Màu Cam (0, 165, 255) - 5 Cảnh báo Vàng = 1 Cảnh báo Cam (80/100) -> PHÁT GIỌNG NÓI NHẮC NHỞ.
        3. VÀNG (Warning): Điểm 60-79, Màu Vàng (0, 255, 255) - Ngáp sâu >= 3s, chớp mắt chậm -> KHÔNG PHÁT ÂM THANH.
        4. XANH (Normal): Điểm < 60, Màu Xanh lá (0, 255, 0) - Tỉnh táo, an toàn -> KHÔNG PHÁT ÂM THANH.
        5. Mỗi lần tỉnh táo: điểm lập tức trở về 0đ.
        """
        if current_time is None:
            current_time = time.time()

        # Tự động giải tỏa Cảnh Báo Cam sau khi kết thúc giọng nói: RESET TOÀN BỘ ĐIỂM PHẠT VỀ 0
        if self.is_orange_alert:
            voice_dur = getattr(Config, 'ORANGE_VOICE_DURATION', getattr(Config, 'DROWSY_VOICE_DURATION', 6.3))
            if (current_time - self.orange_alert_start_time) >= voice_dur:
                if not self.is_active_hazard:
                    self.reset_all_penalties()

        # Đảm bảo điểm số luôn trong khoảng 0-100
        self.score = max(Config.SCORE_MIN, min(Config.SCORE_MAX, self.score))

        # 1. CẢNH BÁO ĐỎ (Danger / Red): Điểm 100
        is_danger_alert = self.is_active_hazard or (self.score >= 100)
        if is_danger_alert:
            status = "Danger"
            color = (0, 0, 255) # Đỏ BGR
            should_alert = True # Hú còi khẩn cấp
            return status, color, should_alert, self.violation_reason

        # 2. CẢNH BÁO CAM (Orange): Điểm 80 (5 Cảnh báo Vàng = 1 Cảnh báo Cam 80/100)
        is_orange_alert = self.is_orange_alert or (80 <= self.score < 100)
        if is_orange_alert:
            status = "Orange"
            color = (0, 165, 255) # Cam BGR (B=0, G=165, R=255)
            should_alert = True # Kích hoạt phát giọng nói nhắc nhở
            return status, color, should_alert, self.violation_reason

        # 3. CẢNH BÁO VÀNG (Warning / Yellow): Điểm 60-79 (Ngáp sâu, chớp mắt chậm)
        if self.score >= 60:
            status = "Warning"
            color = (0, 255, 255) # Vàng BGR
            should_alert = False # Tuyệt đối không phát âm thanh
            return status, color, should_alert, self.violation_reason

        # 4. XANH (Normal / Green): Điểm < 60
        status = "Normal"
        color = (0, 255, 0) # Xanh lá BGR
        should_alert = False # Không phát âm thanh
        return status, color, should_alert, self.violation_reason

    def reset_all_penalties(self):
        """Reset toàn bộ điểm phạt và trạng thái về 0 sau khi kết thúc giọng nói nhắc nhở."""
        self.score = 0
        self.violation_reason = ""
        self.is_orange_alert = False
        self.orange_alert_start_time = 0.0
        self.slow_blink_count = 0
        self.slow_blink_until = 0.0
        self.confirmed_yawns = []
        self.is_yawning = False
        self.yawn_candidate_start = 0
        self.yawn_warning_logged = False

    def reset(self):
        """Reset trạng thái và điểm về 0 khi kết thúc hoàn toàn phiên vi phạm."""
        self.score = 0
        self.violation_reason = ""
        self.is_orange_alert = False
        self.orange_alert_start_time = 0.0
        self.slow_blink_until = 0.0

        self.eye_closed_time = 0
        self.is_eye_closed = False
        self.slow_blink_count = 0
        self.is_sleeping = False
        
        self.yawn_start_time = 0
        self.yawn_candidate_start = 0
        self.is_yawning = False
        self.yawn_alert_triggered = False
        self.yawn_warning_logged = False
        self.confirmed_yawns = []
        self.last_yawn_time = 0
        
        self.head_drop_start_time = 0
        self.head_closed_start_time = None
        self.is_head_dropped = False
        self.is_active_head_drop = False
        self.sleep_warning_logged = False
        self.head_drop_warning_logged = False