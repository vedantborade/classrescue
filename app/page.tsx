import { ClassRescueApp } from '@/components/ClassRescueApp';
import { TODAY_DATA } from '@/lib/data';

export default function HomePage() {
  return <ClassRescueApp data={TODAY_DATA} />;
}
