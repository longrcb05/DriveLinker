import { NextRequest } from 'next/server';
import TenantController from '@/tenant/controller/TenantController';

export async function GET(request: NextRequest) {
  return TenantController.getUsers(request);
}

export async function POST(request: NextRequest) {
  return TenantController.createUser(request);
}

