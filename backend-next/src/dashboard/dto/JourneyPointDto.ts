/**
 * DTO trả về từng tọa độ hành trình của xe kèm địa chỉ vị trí thực tế (nếu đã phân giải).
 * Tương ứng với com.drivelinker.dashboard.dto.JourneyPointDto trong Java.
 */
export class JourneyPointDto {
  latitude: number | null = null;
  longitude: number | null = null;
  speed: number | null = null;
  recordedAt: Date | null = null;
  location: string | null = null;
}

export type JourneyRangePreset = '1h' | '4h' | '8h' | '24h' | 'custom';

export interface JourneySummaryDto {
  vehicleId: number;
  licensePlate: string;
  range: JourneyRangePreset;
  from: string;
  to: string;
  pointCount: number;
  totalDistanceKm: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  durationMinutes: number;
  startLocation: string | null;
  endLocation: string | null;
}

export interface JourneyDetailedResponse {
  points: JourneyPointDto[];
  summary: JourneySummaryDto;
}

export default JourneyPointDto;
