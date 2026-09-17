import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { deleteDepartment } from '@/lib/institution-service';

export const dynamic = 'force-dynamic';

export async function DELETE(
  request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) {
    return errorResponse;
  }

  const { id } = await props.params;
  const deleted = await deleteDepartment(auth.user.institutionId, id, auth.user.id);

  if (!deleted) {
    return NextResponse.json({ error: 'Department not found' }, { status: 404 });
  }

  return NextResponse.json({ success: true, message: 'Department deleted successfully' });
}
