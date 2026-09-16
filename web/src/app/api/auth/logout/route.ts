import { NextResponse } from 'next/server';
import { extractTokenFromRequest, revokeSession, clearSessionCookie } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const token = extractTokenFromRequest(request);
    if (token) {
      await revokeSession(token);
    }

    const response = NextResponse.json(
      { success: true, message: 'Logged out successfully' },
      { status: 200 }
    );

    clearSessionCookie(response);
    return response;
  } catch {
    return NextResponse.json(
      { error: 'An unexpected logout error occurred' },
      { status: 500 }
    );
  }
}
