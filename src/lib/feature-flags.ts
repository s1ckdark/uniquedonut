// 기능 보류 스위치. 꺼져 있으면 허브 카드가 빠지고 페이지·API는 404를 돌려준다.
// 다시 켜려면 true로 바꾼 뒤 배포한다.
export const AI_LESSON_ENABLED: boolean = false; // AI 학습지(/ai-lesson) — 2026-12-08 보류

// 글씨 연습 AI 글자 확인 스위치. 끄면 /api/handwriting/check가 404를 돌려주고
// 페이지에서 글자 확인 줄을 숨긴다. 글씨 앨범은 그대로 동작한다.
export const HANDWRITING_AI_ENABLED: boolean = true;

/** 허브에 보여 줄 콘텐츠. AI 학습지가 보류 중이면 목록에서 뺀다. */
export function visibleGinoContents<T extends { slug: string }>(
  contents: readonly T[],
  aiLessonEnabled: boolean = AI_LESSON_ENABLED,
): T[] {
  return aiLessonEnabled
    ? [...contents]
    : contents.filter((content) => content.slug !== "ai-lesson");
}
