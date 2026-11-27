import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { createPlatformInstitution, isPlatformOperator, listPlatformInstitutions } from '@/lib/platform-institutions';
import { ServiceError } from '@/lib/service-error';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) return errorResponse;
  if (!(await isPlatformOperator(auth.user.id))) {
    return NextResponse.json({ error: 'Platform operator access is required.' }, { status: 403 });
  }
  return NextResponse.json({ institutions: await listPlatformInstitutions() });
}

export async function POST(request: Request) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) return errorResponse;

  try {
    const input = await request.json();
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return NextResponse.json({ error: 'Enter the institution and administrator details.' }, { status: 400 });
    }
    const institution = await createPlatformInstitution(auth.user.id, input);
    return NextResponse.json({ institution }, { status: 201 });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: 'Enter the institution and administrator details.' }, { status: 400 });
    }
    if (error instanceof ServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: 'Could not create the institution. Try again.' }, { status: 500 });
  }
}
