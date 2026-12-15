// 통신 계층. 교사 화면(HostNet)이 "방"이 되고 학생(ClientNet)이 그 방에 들어온다.
// 게임 로직은 HostNet / ClientNet 의 send / broadcast / onMessage 만 사용한다.
//   - config.js 의 FIREBASE_URL 이 있으면: Firebase를 거치는 방식 (net-cloud.js)
//   - 비어 있으면: 기기끼리 직접 연결하는 P2P 방식 (이 파일, PeerJS / WebRTC)
/* global Peer */
import { PEER_PREFIX, FIREBASE_URL } from './config.js';
import { randomCode } from './util.js';
import { CloudHostNet, CloudClientNet } from './net-cloud.js';

export const NET_KIND = FIREBASE_URL ? 'cloud' : 'p2p';

/**
 * 전송 간격(ms). snap: 선생님 → 모두 위치, full: 전체 위치, move/idle: 학생 → 선생님 (움직일 때/가만히 있을 때)
 * Firebase는 무료 사용량이 정해져 있어서 조금 드물게 보낸다. 화면에서는 사이를 부드럽게 이어 그린다.
 */
export const NET_RATE = NET_KIND === 'cloud'
  ? { snap: 180, full: 3000, move: 140, idle: 2500 }
  : { snap: 0, full: 1000, move: 90, idle: 1000 };

const PEER_OPTS = { debug: 1 };

function makePeer(id) {
  if (typeof window.Peer !== 'function') throw new Error('PeerJS를 불러오지 못했어요 (vendor/peerjs.min.js)');
  return id ? new window.Peer(id, PEER_OPTS) : new window.Peer(PEER_OPTS);
}

class PeerHostNet {
  /**
   * @param {{onOpen?:(cid:string)=>void, onMessage?:(cid:string,msg:any)=>void, onClose?:(cid:string)=>void, onStatus?:(s:string)=>void}} handlers
   */
  constructor(handlers) {
    this.h = handlers;
    this.conns = new Map();
    this.peer = null;
    this.code = null;
    this.destroyed = false;
  }

  /** 방을 연다. 같은 코드를 쓰려다 아직 이전 연결이 남아 있으면 잠시 기다렸다 다시 시도한다. */
  start(preferred) {
    return new Promise((resolve, reject) => {
      let tries = 0;
      const attempt = (code) => {
        tries++;
        let peer;
        try {
          peer = makePeer(PEER_PREFIX + code);
        } catch (e) {
          reject(e);
          return;
        }
        let opened = false;
        peer.on('open', () => {
          opened = true;
          this.peer = peer;
          this.code = code;
          this.wire(peer);
          this.h.onStatus?.('online');
          resolve(code);
        });
        peer.on('error', (err) => {
          if (opened) {
            this.h.onStatus?.('error:' + err.type);
            return;
          }
          peer.destroy();
          if (err.type === 'unavailable-id') {
            if (preferred && code === preferred && tries < 5) setTimeout(() => attempt(code), 2000);
            else if (tries < 10) attempt(randomCode());
            else reject(err);
          } else if (tries < 4 && ['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
            setTimeout(() => attempt(code), 1500);
          } else reject(err);
        });
      };
      attempt(preferred || randomCode());
    });
  }

  wire(peer) {
    peer.on('connection', (conn) => {
      const cid = conn.connectionId;
      conn.on('open', () => {
        this.conns.set(cid, conn);
        this.h.onOpen?.(cid);
      });
      conn.on('data', (d) => {
        try {
          this.h.onMessage?.(cid, typeof d === 'string' ? JSON.parse(d) : d);
        } catch (e) {
          console.warn('bad message', e);
        }
      });
      const closed = () => {
        if (this.conns.delete(cid)) this.h.onClose?.(cid);
      };
      conn.on('close', closed);
      conn.on('error', closed);
      // 연결 상태가 failed/closed로 바뀌었는데 close 이벤트가 안 오는 경우 대비
      setTimeout(() => {
        const pc = conn.peerConnection;
        if (pc) {
          pc.addEventListener('connectionstatechange', () => {
            if (pc.connectionState === 'failed' || pc.connectionState === 'closed') closed();
          });
        }
      }, 0);
    });
    peer.on('disconnected', () => {
      // 신호 서버와의 연결만 끊긴 상태 (기존 학생 연결은 유지됨). 새 학생이 들어올 수 있게 다시 붙는다.
      this.h.onStatus?.('reconnecting');
      if (this.destroyed) return;
      const retry = () => {
        if (this.destroyed || !peer.disconnected) return;
        try {
          peer.reconnect();
        } catch {
          /* 다음 시도 */
        }
        setTimeout(retry, 3000);
      };
      setTimeout(retry, 1000);
    });
    peer.on('open', () => this.h.onStatus?.('online'));
  }

  /** 이 학생과의 P2P 연결이 아직 살아 있는지 (조용해도 연결 자체는 멀쩡할 수 있다) */
  alive(cid) {
    const c = this.conns.get(cid);
    if (!c || !c.open) return false;
    const st = c.peerConnection?.connectionState;
    return !st || st === 'connected' || st === 'connecting' || st === 'new';
  }

  send(cid, msg) {
    const c = this.conns.get(cid);
    if (!c || !c.open) return false;
    try {
      c.send(msg);
      return true;
    } catch {
      return false;
    }
  }

  broadcast(msg, except) {
    for (const [cid, c] of this.conns) {
      if (cid === except || !c.open) continue;
      try {
        c.send(msg);
      } catch {
        /* 다음 */
      }
    }
  }

  drop(cid) {
    const c = this.conns.get(cid);
    if (c) {
      try {
        c.close();
      } catch {
        /* 무시 */
      }
    }
    if (this.conns.delete(cid)) this.h.onClose?.(cid);
  }

  destroy() {
    this.destroyed = true;
    try {
      this.peer?.destroy();
    } catch {
      /* 무시 */
    }
  }
}

class PeerClientNet {
  /**
   * @param {string} code 방 코드
   * @param {{onOpen?:()=>void, onMessage?:(msg:any)=>void, onClose?:()=>void, onStatus?:(s:string, detail?:any)=>void}} handlers
   */
  constructor(code, handlers) {
    this.code = code;
    this.h = handlers;
    this.peer = null;
    this.conn = null;
    this.stopped = false;
    this.everConnected = false;
    this.retryTimer = 0;
    this.dialTimer = 0;
    this.failCount = 0;
  }

  connect() {
    this.stopped = false;
    this.h.onStatus?.('connecting');
    if (this.peer && !this.peer.destroyed) {
      if (this.peer.disconnected) this.peer.reconnect();
      else this.dial();
      return;
    }
    let peer;
    try {
      peer = makePeer(null);
    } catch (e) {
      this.h.onStatus?.('fatal', e.message);
      return;
    }
    this.peer = peer;
    peer.on('open', () => this.dial());
    peer.on('error', (err) => {
      if (err.type === 'peer-unavailable') {
        // 방이 없음 (코드가 틀렸거나, 선생님 화면이 닫혔거나 새로고침 중)
        this.failCount++;
        this.h.onStatus?.(this.everConnected ? 'host-missing' : 'no-room', this.failCount);
        this.scheduleRetry(this.everConnected ? 2500 : 4000);
      } else if (['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'].includes(err.type)) {
        this.h.onStatus?.('network');
        this.scheduleRetry(3000);
      } else {
        this.h.onStatus?.('error', err.type);
        this.scheduleRetry(3000);
      }
    });
    peer.on('disconnected', () => {
      if (this.stopped) return;
      setTimeout(() => {
        if (!this.stopped && peer.disconnected && !peer.destroyed) {
          try {
            peer.reconnect();
          } catch {
            /* 무시 */
          }
        }
      }, 1500);
    });
  }

  dial() {
    if (this.stopped || !this.peer || this.peer.disconnected) return;
    clearTimeout(this.dialTimer);
    for (const old of [this.conn, this.pending]) {
      if (!old) continue;
      try {
        old.close();
      } catch {
        /* 무시 */
      }
    }
    this.conn = null;
    const conn = this.peer.connect(PEER_PREFIX + this.code, { serialization: 'json', reliable: true });
    this.pending = conn;
    let opened = false;
    this.dialTimer = setTimeout(() => {
      if (opened || this.stopped) return;
      // 연결이 오래 안 되면(방화벽 등) 다시 시도
      this.failCount++;
      this.h.onStatus?.('slow', this.failCount);
      try {
        conn.close();
      } catch {
        /* 무시 */
      }
      this.scheduleRetry(500);
    }, 15000);
    conn.on('open', () => {
      opened = true;
      clearTimeout(this.dialTimer);
      this.conn = conn;
      this.everConnected = true;
      this.failCount = 0;
      this.h.onStatus?.('open');
      this.h.onOpen?.();
    });
    conn.on('data', (d) => {
      try {
        this.h.onMessage?.(typeof d === 'string' ? JSON.parse(d) : d);
      } catch (e) {
        console.warn('bad message', e);
      }
    });
    const closed = () => {
      if (this.conn !== conn) return;
      this.conn = null;
      this.h.onClose?.();
      if (!this.stopped) {
        this.h.onStatus?.('reconnecting');
        this.scheduleRetry(1500);
      }
    };
    conn.on('close', closed);
    conn.on('error', closed);
    setTimeout(() => {
      const pc = conn.peerConnection;
      if (pc) {
        pc.addEventListener('connectionstatechange', () => {
          if (pc.connectionState === 'failed') closed();
        });
      }
    }, 0);
  }

  scheduleRetry(ms) {
    if (this.stopped) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      if (this.stopped || this.conn) return;
      if (!this.peer || this.peer.destroyed) this.connect();
      else if (this.peer.disconnected) {
        try {
          this.peer.reconnect();
        } catch {
          this.peer.destroy();
          this.peer = null;
          this.connect();
        }
      } else this.dial();
    }, ms);
  }

  get connected() {
    return !!(this.conn && this.conn.open);
  }

  send(msg) {
    if (!this.connected) return false;
    try {
      this.conn.send(msg);
      return true;
    } catch {
      return false;
    }
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.dialTimer);
    try {
      this.conn?.close();
    } catch {
      /* 무시 */
    }
    try {
      this.peer?.destroy();
    } catch {
      /* 무시 */
    }
  }
}

export const HostNet = NET_KIND === 'cloud' ? CloudHostNet : PeerHostNet;
export const ClientNet = NET_KIND === 'cloud' ? CloudClientNet : PeerClientNet;
