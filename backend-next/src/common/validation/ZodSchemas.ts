import { z } from 'zod';

export const telemetryPayloadSchema = z.object({
  eventId: z.string().trim().min(1, 'Thiếu eventId').max(50, 'eventId tối đa 50 ký tự'),
  latitude: z
    .number({ error: 'Vĩ độ (latitude) phải là số' })
    .finite('Vĩ độ không hợp lệ')
    .min(-90, 'Vĩ độ phải >= -90')
    .max(90, 'Vĩ độ phải <= 90'),
  longitude: z
    .number({ error: 'Kinh độ (longitude) phải là số' })
    .finite('Kinh độ không hợp lệ')
    .min(-180, 'Kinh độ phải >= -180')
    .max(180, 'Kinh độ phải <= 180'),
  speed: z
    .number({ error: 'Tốc độ phải là số' })
    .finite('Tốc độ không hợp lệ')
    .min(0, 'Tốc độ không được âm')
    .max(300, 'Tốc độ không được vượt quá 300 km/h')
    .optional()
    .nullable(),
  vehiclePlate: z.string().trim().max(30).optional().nullable(),
  movementStatus: z.enum(['MOVING', 'STOPPED', 'PARKED']).optional().nullable(),
  recordedAt: z.string().min(1, 'Thiếu thời gian recordedAt'),
});

export const aiResultPayloadSchema = z.object({
  eventId: z.string().trim().min(1, 'Thiếu eventId').max(50, 'eventId tối đa 50 ký tự'),
  drowsinessScore: z
    .number({ error: 'drowsinessScore phải là số' })
    .finite()
    .min(0, 'drowsinessScore phải >= 0')
    .max(100, 'drowsinessScore phải <= 100')
    .optional()
    .nullable(),
  eyeStatus: z.string().trim().max(20).optional().nullable(),
  headPoseStatus: z.string().trim().max(50).optional().nullable(),
  ear: z.number().finite().optional().nullable(),
  mar: z.number().finite().optional().nullable(),
  fps: z.number().finite().optional().nullable(),
  alertLevel: z.string().trim().max(20).optional().nullable(),
  vehiclePlate: z.string().trim().max(30).optional().nullable(),
  occurredAt: z.string().min(1, 'Thiếu thời gian occurredAt'),
});

export const priceRequestPayloadSchema = z.object({
  proposedPrice: z
    .number({ error: 'Giá đề xuất phải là số' })
    .finite('Giá đề xuất không hợp lệ')
    .positive('Giá đề xuất phải lớn hơn 0')
    .max(10_000_000_000, 'Giá đề xuất vượt quá giới hạn 10 tỷ VNĐ'),
  reason: z
    .string()
    .trim()
    .min(3, 'Vui lòng nhập lý do đổi giá (ít nhất 3 ký tự)')
    .max(500, 'Lý do đổi giá tối đa 500 ký tự'),
});

export const alertPayloadSchema = z.object({
  eventId: z.string().trim().min(1, 'Thiếu eventId').max(80, 'eventId tối đa 80 ký tự'),
  alertType: z.string().trim().min(1, 'Thiếu alertType').max(60, 'alertType tối đa 60 ký tự'),
  severityLevel: z.string().trim().min(1, 'Thiếu severityLevel').max(30, 'severityLevel tối đa 30 ký tự'),
  drowsinessScore: z.number().finite().min(0).max(100).optional().nullable(),
  latitude: z.number().finite().min(-90).max(90).optional().nullable(),
  longitude: z.number().finite().min(-180).max(180).optional().nullable(),
  reason: z.string().trim().max(255).optional().nullable(),
  folder: z.string().trim().max(60).optional().nullable(),
  ear: z.number().finite().optional().nullable(),
  mar: z.number().finite().optional().nullable(),
  vehiclePlate: z.string().trim().max(30).optional().nullable(),
  isDriving: z.boolean().optional().nullable(),
  movementStatus: z.enum(['MOVING', 'STOPPED', 'PARKED']).optional().nullable(),
  occurredAt: z.union([z.string().min(1, 'Thiếu thời gian occurredAt'), z.date()]),
});

