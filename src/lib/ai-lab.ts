// AI Lab: Cloudflare Workers AI 무료 플랜 실험실 — 모델 카탈로그와 입력
// 검증. Pure module — no DOM, no React.
//
// 모델 화이트리스트는 서버에서 강제된다(클라이언트가 임의 모델 문자열을
// 넘길 수 없음). 카탈로그는 배포 후 라이브 검증으로 유지한다.

export type AiMode = "text" | "image";

export interface AiModel {
  id: string; // Workers AI 모델명 (예: @cf/meta/llama-3.1-8b-instruct)
  label: string;
  blurb: string;
  /** text: 응답 최대 토큰 / image: (미사용) */
  maxTokens: number;
}

export const TEXT_MODELS: AiModel[] = [
  {
    id: "@cf/meta/llama-4-scout-17b-16e-instruct",
    label: "Llama 4 Scout 17B",
    blurb: "빠르고 가벼운 최신 기본 모델 — 짧은 답변에 최적",
    maxTokens: 1024,
  },
  {
    id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    label: "Llama 3.3 70B",
    blurb: "가장 똑똑한 대형 모델 — 긴 글·추론용",
    maxTokens: 2048,
  },
  {
    id: "@cf/qwen/qwen2.5-coder-32b-instruct",
    label: "Qwen 2.5 Coder 32B",
    blurb: "코드 전문 — 스니펫·리팩터 요청에 강함",
    maxTokens: 2048,
  },
];

export const IMAGE_MODEL: AiModel = {
  id: "@cf/black-forest-labs/flux-1-schnell",
  label: "FLUX.1 schnell",
  blurb: "빠른 이미지 생성 — 4스텝, 무료 플랜 친화",
  maxTokens: 0,
};

export const PROMPT_MAX = 2_000;

export function textModel(id: unknown): AiModel | null {
  if (typeof id !== "string") return null;
  return TEXT_MODELS.find((m) => m.id === id) ?? null;
}

export function isImageModel(id: unknown): boolean {
  return typeof id === "string" && id === IMAGE_MODEL.id;
}

export function validatePrompt(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (trimmed.length < 1 || trimmed.length > PROMPT_MAX) return null;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed)) return null;
  return trimmed;
}

/** 파스텔 색 팔레트에서 프롬프트를 해시로 안정적으로 고른다(이미지 배경용). */
export function hashPick(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) >>> 0;
  }
  return h;
}
