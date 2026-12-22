/** 저장 안 한 내용이 있는 화면이 등록해 두면, 아래 탭으로 나가기 전에 먼저 물어본다 */
let guard: (() => boolean) | null = null;
export const setLeaveGuard = (f: (() => boolean) | null) => { guard = f; };
export const canLeave = () => !guard || guard();
