import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { auth, errorResponse } = await requireAuth(request);
  if (errorResponse) {
    return errorResponse;
  }

  return NextResponse.json(
    {
      user: auth.user,
      institution: auth.institution,
      session: {
        id: auth.session.id,
        expiresAt: auth.session.expiresAt,
      },
    },
    { status: 200 }
  );
}
