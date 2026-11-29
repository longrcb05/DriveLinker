#  gps_locator.py
#    - Chức năng: Tự động lấy tọa độ GPS của máy tính khi hệ thống khởi chạy.
#    - Phương pháp 1 (ưu tiên): Windows Location Services (chính xác nhất, dùng Wi-Fi/GPS phần cứng).
#    - Phương pháp 2 (dự phòng): IP Geolocation qua API miễn phí (khi không có quyền truy cập Location).
#    - Kết quả: Cập nhật trực tiếp Config.DINH_VI để hiển thị trên ảnh bằng chứng và màn hình giám sát.

import subprocess
import json
import urllib.request
import threading

# Cache kết quả GPS để không gọi lại nhiều lần
_gps_cache = None
_gps_lock = threading.Lock()


def _get_gps_windows():
    """
    Lấy GPS từ Windows Location Services (System.Device.Location).
    Chính xác nhất vì dùng Wi-Fi triangulation hoặc GPS phần cứng.
    Trả về (lat, lon) hoặc None nếu thất bại.
    """
    try:
        ps_script = (
            "Add-Type -AssemblyName System.Device; "
            "$w = New-Object System.Device.Location.GeoCoordinateWatcher(1); "
            "$w.Start(); "
            "Start-Sleep -Seconds 3; "
            "$p = $w.Position.Location; "
            "if(-not $p.IsUnknown){ "
            "  Write-Output ('{0},{1}' -f $p.Latitude, $p.Longitude) "
            "}; "
            "$w.Stop()"
        )
        result = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            capture_output=True, text=True, timeout=10
        )
        output = result.stdout.strip()
        if output and "," in output:
            parts = output.split(",")
            lat = float(parts[0].strip())
            lon = float(parts[1].strip())
            if -90 <= lat <= 90 and -180 <= lon <= 180:
                return (lat, lon)
    except Exception:
        pass
    return None


def _get_gps_ip():
    """
    Lấy GPS xấp xỉ từ IP Geolocation (dự phòng).
    Độ chính xác: cấp quận/huyện (~1-5km).
    Trả về (lat, lon, city) hoặc None nếu thất bại.
    """
    apis = [
        ("http://ip-api.com/json/", lambda d: (d.get("lat"), d.get("lon"), d.get("city", ""))),
        ("https://ipapi.co/json/", lambda d: (d.get("latitude"), d.get("longitude"), d.get("city", ""))),
    ]

    for url, parser in apis:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "DriveLinkerAI/1.0"})
            with urllib.request.urlopen(req, timeout=5) as response:
                data = json.loads(response.read().decode())
                lat, lon, city = parser(data)
                if lat is not None and lon is not None:
                    return (float(lat), float(lon), city)
        except Exception:
            continue
    return None


def _reverse_geocode(lat, lon):
    """
    Chuyển tọa độ GPS sang tên địa điểm ngắn gọn (quận, thành phố).
    Dùng Nominatim (OpenStreetMap) miễn phí.
    """
    try:
        url = f"https://nominatim.openstreetmap.org/reverse?lat={lat}&lon={lon}&format=json&zoom=12"
        req = urllib.request.Request(url, headers={"User-Agent": "DriveLinkerAI/1.0"})
        with urllib.request.urlopen(req, timeout=5) as response:
            data = json.loads(response.read().decode())
            addr = data.get("address", {})
            # Lấy quận/huyện + thành phố
            district = addr.get("suburb", addr.get("town", addr.get("village", "")))
            city = addr.get("city", addr.get("state", ""))
            if district and city:
                return f"{district}, {city}"
            elif city:
                return city
            elif district:
                return district
            # Dùng display_name rút gọn
            display = data.get("display_name", "")
            if display:
                parts = display.split(",")
                return ", ".join(p.strip() for p in parts[:3])
    except Exception:
        pass
    return ""


def get_location():
    """
    Lấy vị trí GPS hiện tại của máy tính.
    Trả về chuỗi dạng: "16.0649N, 108.2027E (Thanh Khe, Da Nang)"
    Nếu thất bại hoàn toàn, trả về "Khong xac dinh".
    
    Kết quả được cache để lần gọi sau không tốn thời gian.
    """
    global _gps_cache
    with _gps_lock:
        if _gps_cache is not None:
            return _gps_cache

    lat, lon = None, None
    city_hint = ""

    # Phương pháp 1: Windows Location Services
    result = _get_gps_windows()
    if result:
        lat, lon = result
        print(f"📍 [GPS] Windows Location: {lat:.4f}, {lon:.4f}")

    # Phương pháp 2: IP Geolocation (dự phòng)
    if lat is None:
        result = _get_gps_ip()
        if result:
            lat, lon, city_hint = result
            print(f"📍 [GPS] IP Geolocation: {lat:.4f}, {lon:.4f} ({city_hint})")

    if lat is None or lon is None:
        with _gps_lock:
            _gps_cache = "Khong xac dinh"
        return _gps_cache

    # Xác định hướng N/S và E/W
    lat_dir = "N" if lat >= 0 else "S"
    lon_dir = "E" if lon >= 0 else "W"
    location_str = f"{abs(lat):.4f}{lat_dir}, {abs(lon):.4f}{lon_dir}"

    # Reverse geocode để lấy tên địa điểm
    place_name = _reverse_geocode(lat, lon)
    if not place_name and city_hint:
        place_name = city_hint

    if place_name:
        location_str += f" ({place_name})"

    with _gps_lock:
        _gps_cache = location_str

    return location_str


def update_config_gps():
    """
    Lấy GPS và cập nhật trực tiếp vào Config.DINH_VI.
    Chạy trong background thread để không làm chậm khởi động hệ thống.
    """
    try:
        from config import Config
        location = get_location()
        Config.DINH_VI = location
        print(f"📍 [GPS] Đã cập nhật Config.DINH_VI = \"{location}\"")
    except Exception as e:
        print(f"⚠️ [GPS] Lỗi cập nhật định vị: {e}")


def start_gps_background():
    """
    Khởi chạy lấy GPS trong background thread.
    Gọi hàm này 1 lần khi hệ thống khởi động.
    """
    t = threading.Thread(target=update_config_gps, daemon=True, name="GPS-Locator")
    t.start()
    return t


# ============================================================
# Chạy trực tiếp file này để test lấy GPS
# ============================================================
if __name__ == "__main__":
    print("=" * 50)
    print("  DriveLinker AI - GPS Locator Test")
    print("=" * 50)
    location = get_location()
    print(f"\n✅ Kết quả định vị: {location}")
