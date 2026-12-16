export const DEFAULT_MODEL = "gpt-6.1-terra";
export const MODEL_LABEL = "GPT-6.1 Terra · High";
export const DEFAULT_EFFORT = "high";
export const terraAvailable = models => !Array.isArray(models) || models.includes(DEFAULT_MODEL);

export function keyError(error) {
  const detail = [error?.code, error?.message].join(" ");
  if (/expired_api_key|api_key_expired|api key (has |is )?expired/i.test(detail))
    return "무덱스 서버의 API 키가 만료됐어요. 강사님께 키 교체를 요청한 뒤 다시 보내 주세요.";
  if (/invalid_api_key|incorrect api key|no_upstream_key/i.test(detail))
    return "무덱스 서버의 API 키를 사용할 수 없어요. 강사님께 서버 설정 확인을 요청해 주세요.";
  return "";
}
