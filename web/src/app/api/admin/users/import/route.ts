import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { bulkImportUsers, parseUserImportCSV, UserImportInput } from '@/lib/institution-service';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) {
    return errorResponse;
  }

  try {
    const contentType = request.headers.get('content-type') || '';
    let users: UserImportInput[] = [];
    let skipDuplicates = false;
    let defaultPassword = 'StudentDefault2026!';

    if (contentType.includes('text/csv')) {
      const csvText = await request.text();
      users = parseUserImportCSV(csvText);
    } else {
      const body = await request.json();
      if (typeof body.csv === 'string') {
        users = parseUserImportCSV(body.csv);
      } else if (Array.isArray(body.users)) {
        users = body.users;
      } else {
        return NextResponse.json(
          { error: 'Validation Error: Expected "users" array or "csv" text' },
          { status: 400 }
        );
      }

      if (body.skipDuplicates !== undefined) {
        skipDuplicates = Boolean(body.skipDuplicates);
      }
      if (typeof body.defaultPassword === 'string' && body.defaultPassword.length >= 8) {
        defaultPassword = body.defaultPassword;
      }
    }

    if (users.length === 0) {
      return NextResponse.json(
        { error: 'No user records provided for import' },
        { status: 400 }
      );
    }

    const result = await bulkImportUsers({
      institutionId: auth.user.institutionId,
      actorId: auth.user.id,
      users,
      skipDuplicates,
      defaultPassword,
    });

    return NextResponse.json(
      {
        success: true,
        summary: {
          total: result.total,
          imported: result.imported,
          skipped: result.skipped,
          failed: result.failed,
        },
        users: result.users,
        errors: result.errors,
      },
      { status: 200 }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Bulk import failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
