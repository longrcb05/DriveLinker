#  gps_locator.py
#    - Chức năng: Tự động lấy tọa độ GPS của máy tính / thiết bị biên khi hệ thống khởi chạy.
#    - Phương pháp 1 (Windows): Windows Location Services (System.Device.Location).
#    - Phương pháp 2 (Đa nền tảng - HTTPS): IP Geolocation qua các API HTTPS miễn phí.
#    - Kết quả: Cập nhật trực tiếp Config.DINH_VI, KHÔNG cache lỗi vĩnh viễn (tự thử lại sau TTL ngắn).

import json
import subprocess
import sys
import threading
import time
import urllib.request

# Cache kết quả GPS có thời hạn (TTL) — không giữ lỗi mãi mãi
_gps_cache = None
_gps_coords_cache = None
_gps_cache_expires_at = 0.0
_gps_lock = threading.Lock()


def get_last_coordinates():
    """Trả về tuple (lat, lon) hợp lệ gần nhất nếu đã xác định được GPS, ngược lại None."""
    with _gps_lock:
        return _gps_coords_cache

SUCCESS_CACHE_TTL_SECONDS = 1800.0  # 30 phút cho kết quả GPS thành công
FAILURE_RETRY_TTL_SECONDS = 60.0    # 60 giây sẽ tự thử lại nếu trước đó mất mạng / lỗi


def _get_gps_windows():
    """
    Lấy GPS từ Windows Location Services (chỉ chạy trên Windows).
    Trả về (lat, lon) hoặc None nếu thất bại hoặc không phải Windows.
    """
    if sys.platform != "win32":
        return None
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
            capture_output=True,
            text=True,
            timeout=10,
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
    Lấy GPS xấp xỉ qua các API HTTPS (hoạt động trên Windows / Linux / macOS).
    Trả về (lat, lon, city) hoặc None nếu thất bại.
    """
    apis = [
        ("https://ipwho.is/", lambda d: (d.get("latitude"), d.get("longitude"), d.get("city", "")) if d.get("success", True) else (None, None, "")),
        ("https://ipapi.co/json/", lambda d: (d.get("latitude"), d.get("longitude"), d.get("city", ""))),
    ]

    for url, parser in apis:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "DriveLinkerAI/1.0"})
            with urllib.request.urlopen(req, timeout=5) as response:
                data = json.loads(response.read().decode("utf-8"))
                lat, lon, city = parser(data)
                if lat is not None and lon is not None:
                    lat_f = float(lat)
                    lon_f = float(lon)
                    if -90 <= lat_f <= 90 and -180 <= lon_f <= 180:
                        return (lat_f, lon_f, str(city or ""))
        except Exception:
            continue
    return None


def _reverse_geocode(lat, lon):
    """
    Chuyển tọa độ GPS sang tên địa điểm ngắn gọn qua Nominatim HTTPS.
    """
    try:
        url = f"https://nominatim.openstreetmap.org/reverse?lat={lat}&lon={lon}&format=json&zoom=12"
        req = urllib.request.Request(url, headers={"User-Agent": "DriveLinkerAI/1.0"})
        with urllib.request.urlopen(req, timeout=5) as response:
            data = json.loads(response.read().decode("utf-8"))
            addr = data.get("address", {})
            district = addr.get("suburb", addr.get("town", addr.get("village", "")))
            city = addr.get("city", addr.get("state", ""))
            if district and city:
                return f"{district}, {city}"
            if city:
                return city
            if district:
                return district
            display = data.get("display_name", "")
            if display:
                parts = display.split(",")
                return ", ".join(p.strip() for p in parts[:3])
    except Exception:
        pass
    return ""


def get_location(force_refresh: bool = False):
    """
    Lấy vị trí GPS hiện tại của thiết bị.
    Trả về chuỗi dạng: "16.0649N, 108.2027E (Thanh Khe, Da Nang)"
    Nếu thất bại, trả về "Khong xac dinh" và KHÔNG cache vĩnh viễn (sẽ thử lại sau 60s).
    """
    global _gps_cache, _gps_coords_cache, _gps_cache_expires_at
    now = time.monotonic()
    with _gps_lock:
        if not force_refresh and _gps_cache is not None and now < _gps_cache_expires_at:
            return _gps_cache

    lat, lon = None, None
    city_hint = ""

    # Phương pháp 1: Windows Location Services (chỉ chạy trên Windows)
    result = _get_gps_windows()
    if result:
        lat, lon = result
        print(f"📍 [GPS] Windows Location: {lat:.4f}, {lon:.4f}")

    # Phương pháp 2: IP Geolocation qua HTTPS (đa nền tảng)
    if lat is None:
        result = _get_gps_ip()
        if result:
            lat, lon, city_hint = result
            print(f"📍 [GPS] IP Geolocation (HTTPS): {lat:.4f}, {lon:.4f} ({city_hint})")

    if lat is None or lon is None:
        with _gps_lock:
            _gps_cache = None
            _gps_cache_expires_at = time.monotonic() + FAILURE_RETRY_TTL_SECONDS
        return "Khong xac dinh"

    lat_dir = "N" if lat >= 0 else "S"
    lon_dir = "E" if lon >= 0 else "W"
    location_str = f"{abs(lat):.4f}{lat_dir}, {abs(lon):.4f}{lon_dir}"

    place_name = _reverse_geocode(lat, lon)
    if not place_name and city_hint:
        place_name = city_hint

    if place_name:
        location_str += f" ({place_name})"

    with _gps_lock:
        _gps_cache = location_str
        _gps_coords_cache = (float(lat), float(lon))
        _gps_cache_expires_at = time.monotonic() + SUCCESS_CACHE_TTL_SECONDS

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
        print(f'📍 [GPS] Đã cập nhật Config.DINH_VI = "{location}"')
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


if __name__ == "__main__":
    print("=" * 50)
    print("  DriveLinker AI - GPS Locator Test (HTTPS)")
    print("=" * 50)
    location = get_location(force_refresh=True)
    print(f"\n✅ Kết quả định vị: {location}")
