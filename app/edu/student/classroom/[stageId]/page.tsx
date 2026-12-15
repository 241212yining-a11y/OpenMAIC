'use client';

import { useParams } from 'next/navigation';
import { StudentClassroomViewer } from '@/components/edu/StudentClassroomViewer';
import { MediaStageProvider } from '@/lib/contexts/media-stage-context';

export default function EduStudentClassroomPage() {
  const params = useParams<{ stageId: string }>();
  return (
    <MediaStageProvider value={params.stageId}>
      <StudentClassroomViewer stageId={params.stageId} />
    </MediaStageProvider>
  );
}
