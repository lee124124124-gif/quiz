// 게임 전체에서 공유하는 설정과 월드 배치 값.
// 1 블록 = 1 단위. 캐릭터 키는 2 블록. 정면(문제 화면)은 -z 방향.

// PeerJS 공용 서버에서 다른 앱과 방 이름이 겹치지 않도록 붙이는 접두어.
// 교사/학생 화면이 같은 접두어를 써야 서로 찾을 수 있다.
export const PEER_PREFIX = 'ggbell-v1-';
export const PROTOCOL = 1;

// 학생 접속 링크(QR)에 쓸 공개 주소. 비워 두면 지금 열린 주소를 기준으로 만든다.
// 예) 교사는 로컬에서 열고 학생은 배포된 주소로 들어오게 하려면:
//     export const PUBLIC_URL = 'https://my-goldenbell.vercel.app/';
export const PUBLIC_URL = '';

// 학생과 선생님 화면을 이어 주는 방식.
//   비워 두면  : P2P(기기끼리 직접 연결). 학교 와이파이가 막는 경우가 많다.
//   주소를 넣으면: Firebase Realtime Database를 거쳐 연결. 일반 웹사이트와 같은 통로(HTTPS)를 써서 학교 와이파이용으로 알맞다.
// Firebase 콘솔 → Realtime Database 화면 위쪽에 보이는 주소를 그대로 붙여 넣는다. (README의 "Firebase 연결하기")
// 예) export const FIREBASE_URL = 'https://my-quiz-default-rtdb.asia-southeast1.firebasedatabase.app';

// 여러 PC에서 같은 문제 보기(비밀번호로 잇기). apiKey 가 비어 있으면 이 기능은 꺼지고 문제는 이 PC에만 저장된다.
// Firebase 콘솔 → 프로젝트 설정 → 일반 → 내 앱(웹)의 firebaseConfig 에서 복사한다. 이 값은 공개돼도 되는 값이다.
export const FIREBASE_AUTH = {
  apiKey: 'AIzaSyD-oB1knwfrDWMNoLLi1pcU3ah0Z3OIDjo',
  authDomain: 'quiz-c8c6c.firebaseapp.com',
  projectId: 'quiz-c8c6c',
};
export const FIREBASE_URL = 'https://quiz-c8c6c-default-rtdb.asia-southeast1.firebasedatabase.app';

export const WORLD = {
  island: { minX: -28, maxX: 28, minZ: -20, maxZ: 22 },
  walk: { minX: -24.5, maxX: 24.5, minZ: -12.6, maxZ: 19.5 },
  // O 구역: x ∈ [-halfW, -line], X 구역: x ∈ [line, halfW], z ∈ [minZ, maxZ]
  zone: { halfW: 17, minZ: -11, maxZ: 7, line: 1 },
  startLine: { z0: 8, z1: 9 },
  spawn: { minX: -12, maxX: 12, minZ: 11, maxZ: 17 },
  screen: { z: -15.5, y: 3, w: 24, h: 12 },
  podiumZ: -9.5,
};

// 시상대: 1등 가운데, 2등 왼쪽, 3등 오른쪽 (학생들이 바라보는 방향 기준)
export const PODIUM = [
  { rank: 1, x: 0, h: 2.4, color: 0xf3c234 },
  { rank: 2, x: -2.6, h: 1.6, color: 0xc8d0dc },
  { rank: 3, x: 2.6, h: 1.0, color: 0xcd7f32 },
];
export const PODIUM_SIZE = 2.2;

export function zoneAt(x, z) {
  const Z = WORLD.zone;
  if (z < Z.minZ || z > Z.maxZ) return null;
  if (x <= -Z.line && x >= -Z.halfW) return 'O';
  if (x >= Z.line && x <= Z.halfW) return 'X';
  return null;
}

export const QUESTION_DEFAULTS = { points: 10, time: 20 };

export const HOST_DEFAULT_SETTINGS = {
  autoNext: false,   // 정답 공개/순위 화면을 자동으로 넘김
  interim: true,     // 매 문제 뒤 중간 순위 보여주기
  resetPos: true,    // 문제마다 학생들을 출발선 뒤로 모으기
  revealSec: 6,
  rankSec: 6,
  sound: true,
  music: true,
};

export const PLAYER_SPEED = 6.2;
export const TEACHER_SPEED = 9;
export const JUMP_SPEED = 8.5;
export const GRAVITY = 26;
