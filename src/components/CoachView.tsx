import { CoachChat } from './CoachChat';

/** 분석 → AI 코치 (식단 탭과 같은 대화) */
export function CoachView({ onExit }: { onExit?: () => void }) {
  return <CoachChat onExit={onExit} quick={['이번 주 운동 피드백', '정체된 종목 어떻게 할까?', '부족한 부위 있어?', '오늘 단백질 충분해?']} />;
}
