'use client';

import { useParams } from 'next/navigation';
import { StudentClassroomViewer } from '@/components/edu/StudentClassroomViewer';

export default function EduStudentClassroomPage() {
  const params = useParams<{ stageId: string }>();
  return <StudentClassroomViewer stageId={params.stageId} />;
}
