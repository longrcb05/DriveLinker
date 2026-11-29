import { NextRequest } from 'next/server';
import EvidenceController from '@/tracking/controller/EvidenceController';

export async function POST(request: NextRequest) {
  return EvidenceController.uploadEvidence(request);
}

