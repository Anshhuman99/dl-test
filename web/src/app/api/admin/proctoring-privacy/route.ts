import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { deleteTemplate, getPrivacyPolicy, listPrivacyAudit, updatePrivacyPolicy, updateTemplateHold } from '@/lib/biometric-privacy';
import { handleApiError, ServiceError } from '@/lib/cbt-service';

export async function GET(request: Request) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) return errorResponse;
  const audit = new URL(request.url).searchParams.has('audit');
  return NextResponse.json(
    audit ? { entries: await listPrivacyAudit(auth.user.institutionId) } : await getPrivacyPolicy(auth.user.institutionId),
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function PUT(request: Request) {
  const { auth, errorResponse } = await requireRole(request, ['ADMIN']);
  if (errorResponse) return errorResponse;
  try {
    const { id, institutionId } = auth.user;
    const data = await request.json();
    if (data?.action === 'policy') {
      return NextResponse.json(await updatePrivacyPolicy(institutionId, id, data.policy));
    }
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data?.studentId)) {
      throw new ServiceError('Choose a student first.', 400);
    }
    if (data.action === 'hold' && typeof data.hold === 'boolean') {
      await updateTemplateHold(institutionId, id, data.studentId, data.hold);
    } else if (data.action === 'delete') {
      await deleteTemplate(institutionId, id, data.studentId);
    } else {
      throw new ServiceError('Choose a valid privacy action.', 400);
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    return handleApiError(error, 400);
  }
}
