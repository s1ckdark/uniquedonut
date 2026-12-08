import { notFound } from "next/navigation";
import AiLessonClient from "./AiLessonClient";
import { AI_LESSON_ENABLED } from "@/lib/feature-flags";

// AI 학습지는 보류 중이다(2026-12-08). 스위치를 켜면 학습지 화면을 그린다.
export default function AiLessonPage() {
  if (!AI_LESSON_ENABLED) notFound();
  return <AiLessonClient />;
}
