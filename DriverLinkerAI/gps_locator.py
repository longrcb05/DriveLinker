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

# Cache Reverse Geocoding theo ô lưới ~11m (4 chữ số thập phân) để tránh gọi Nominatim lặp lại
_geocode_cache = {}
_geocode_lock = threading.Lock()
_last_geocode_request_at = 0.0
GEOCODE_CACHE_TTL_SECONDS = 21600.0  # 6 giờ cho địa chỉ đã phân giải thành công
GEOCODE_FAIL_TTL_SECONDS = 120.0     # 2 phút nếu tạm thời lỗi mạng
GEOCODE_MAX_ENTRIES = 500
GEOCODE_MIN_INTERVAL_SECONDS = 1.1


def _format_vietnam_address(addr: dict, display_name: str = "") -> str:
    """
    Chuẩn hóa địa chỉ thực tế theo cấu trúc:
    Số nhà (nếu có), Tên đường, Phường/Xã, Tỉnh/Thành phố.
    """
    if not isinstance(addr, dict):
        addr = {}

    house = str(addr.get("house_number") or "").strip()
    road = str(
        addr.get("road")
        or addr.get("pedestrian")
        or addr.get("residential")
        or addr.get("highway")
        or ""
    ).strip()
    street = f"{house} {road}".strip() if (house and road) else (road or house)

    ward = str(
        addr.get("quarter")
        or addr.get("suburb")
        or addr.get("village")
        or addr.get("hamlet")
        or addr.get("town")
        or addr.get("city_district")
        or ""
    ).strip()

    city = str(
        addr.get("city")
        or addr.get("state")
        or addr.get("province")
        or addr.get("county")
        or ""
    ).strip()

    parts = []
    for part in (street, ward, city):
        if part and part not in parts:
            parts.append(part)

    if parts:
        return ", ".join(parts)

    if display_name:
        fallback_parts = [p.strip() for p in str(display_name).split(",") if p.strip()]
        # Bỏ mã bưu chính và tên quốc gia cuối cùng nếu có quá 3 thành phần
        filtered = [p for p in fallback_parts if not p.isdigit() and p.lower() not in ("việt nam", "vietnam")]
        if filtered:
            return ", ".join(filtered[:4])
    return ""


def _format_arcgis_vietnam_address(addr: dict) -> str:
    if not isinstance(addr, dict):
        return ""
    street = str(addr.get("Address") or addr.get("ShortLabel") or addr.get("PlaceName") or "").strip()
    ward_or_city = str(addr.get("City") or addr.get("District") or addr.get("Neighborhood") or "").strip()
    region = str(addr.get("Region") or addr.get("Subregion") or "").strip()

    parts = []
    for part in (street, ward_or_city, region):
        if part and not any(p.lower() == part.lower() for p in parts):
            parts.append(part)
    if parts:
        return ", ".join(parts)

    match_addr = str(addr.get("Match_addr") or "").strip()
    if match_addr:
        tokens = [
            t.strip()
            for t in match_addr.split(",")
            if t.strip() and not t.strip().isdigit() and t.strip().lower() not in ("vnm", "việt nam", "vietnam")
        ]
        if tokens:
            return ", ".join(tokens[:4])
    return ""


def reverse_geocode_address(lat: float, lon: float) -> str:
    """
    Chuyển đổi tọa độ GPS (lat, lon) sang địa chỉ thực tế có dấu tiếng Việt,
    ưu tiên ArcGIS World ReverseGeocode (chính xác 1-2 số nhà tại VN) và fallback Nominatim zoom=17.
    Trả về chuỗi địa chỉ thực tế hoặc "" nếu không xác định được.
    """
    global _last_geocode_request_at
    try:
        lat_f = float(lat)
        lon_f = float(lon)
    except (TypeError, ValueError):
        return ""

    if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lon_f <= 180.0) or (lat_f == 0.0 and lon_f == 0.0):
        return ""

    grid_key = f"{lat_f:.4f},{lon_f:.4f}"
    now = time.monotonic()

    with _geocode_lock:
        cached = _geocode_cache.get(grid_key)
        if cached is not None and now < cached[1]:
            return cached[0]
        wait_needed = GEOCODE_MIN_INTERVAL_SECONDS - (now - _last_geocode_request_at)
        if wait_needed > 0:
            time.sleep(min(wait_needed, 1.5))
        _last_geocode_request_at = time.monotonic()

    resolved = ""
    # 1. Ưu tiên ArcGIS World ReverseGeocode (khớp chuẩn FE & BE)
    try:
        arcgis_url = (
            f"https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode"
            f"?f=pjson&location={lon_f:.6f},{lat_f:.6f}"
            f"&distance=100&langCode=VI&featureTypes=PointAddress,StreetAddress,StreetInt,StreetName,POI"
        )
        req_arc = urllib.request.Request(
            arcgis_url,
            headers={
                "User-Agent": "DriveLinker-DMS/2.0 (telematics-reverse-geocoder)",
                "Accept": "application/json",
            },
        )
        with urllib.request.urlopen(req_arc, timeout=4) as response:
            data = json.loads(response.read().decode("utf-8"))
            if isinstance(data, dict) and not data.get("error") and data.get("address"):
                resolved = _format_arcgis_vietnam_address(data.get("address"))
    except Exception:
        resolved = ""

    # 2. Fallback sang Nominatim zoom=17 nếu ArcGIS tạm lỗi
    if not resolved:
        try:
            url = (
                f"https://nominatim.openstreetmap.org/reverse?"
                f"lat={lat_f:.6f}&lon={lon_f:.6f}&format=jsonv2&addressdetails=1&zoom=17&accept-language=vi"
            )
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": "DriveLinker-DMS/2.0 (telematics-reverse-geocoder)",
                    "Accept-Language": "vi,en;q=0.8",
                },
            )
            with urllib.request.urlopen(req, timeout=5) as response:
                data = json.loads(response.read().decode("utf-8"))
                resolved = _format_vietnam_address(data.get("address", {}), data.get("display_name", ""))
        except Exception:
            resolved = ""

    ttl = GEOCODE_CACHE_TTL_SECONDS if resolved else GEOCODE_FAIL_TTL_SECONDS
    with _geocode_lock:
        if len(_geocode_cache) >= GEOCODE_MAX_ENTRIES:
            oldest_key = next(iter(_geocode_cache))
            _geocode_cache.pop(oldest_key, None)
        _geocode_cache[grid_key] = (resolved, time.monotonic() + ttl)

    return resolved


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
    Chuyển tọa độ GPS sang địa chỉ thực tế (Số nhà, Tên đường, Phường/Xã, Tỉnh/Thành phố) qua Nominatim HTTPS có cache.
    """
    return reverse_geocode_address(lat, lon)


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
