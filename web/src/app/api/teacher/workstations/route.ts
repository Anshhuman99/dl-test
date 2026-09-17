import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { listLabWorkstations, createLabWorkstation } from '@/lib/pilot-service';
import { handleApiError } from '@/lib/cbt-service';

export async function GET(request: NextRequest) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  try {
    const workstations = await listLabWorkstations(
      authCheck.auth.user.institutionId
    );
    return NextResponse.json({ workstations }, { status: 200 });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}

export async function POST(request: NextRequest) {
  const authCheck = await requireRole(request, ['TEACHER', 'ADMIN']);
  if (authCheck.errorResponse) return authCheck.errorResponse;

  try {
    const body = await request.json();
    const { labName, stationCode, ipAddress } = body;

    if (!labName || typeof labName !== 'string') {
      return NextResponse.json(
        { error: 'Valid labName is required.' },
        { status: 400 }
      );
    }
    if (!stationCode || typeof stationCode !== 'string') {
      return NextResponse.json(
        { error: 'Valid stationCode is required.' },
        { status: 400 }
      );
    }

    const workstation = await createLabWorkstation(
      authCheck.auth.user.institutionId,
      labName,
      stationCode,
      ipAddress || null
    );

    return NextResponse.json({ workstation }, { status: 201 });
  } catch (err: unknown) {
    return handleApiError(err, 400);
  }
}
