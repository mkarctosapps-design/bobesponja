/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { 
  Video, ScreenShare, Shield, Copy, Check, AlertCircle, 
  PhoneOff, RefreshCw, Smartphone, Monitor, Camera, 
  Clock, CheckCircle2, XCircle, ChevronRight, Lock, Eye, Volume2, VolumeX, Maximize2, Radio
} from 'lucide-react';

type AppRole = 'home' | 'host' | 'guest';
type SessionStatus = 'idle' | 'waiting' | 'consent_pending' | 'active' | 'rejected' | 'ended';

export default function App() {
  const [role, setRole] = useState<AppRole>('home');
  const [sessionId, setSessionId] = useState<string>('');
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('idle');
  const [copied, setCopied] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Media & WebRTC states
  const [socket, setSocket] = useState<Socket | null>(null);
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [hasCamera, setHasCamera] = useState<boolean>(true);
  const [hasScreen, setHasScreen] = useState<boolean>(true);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [sessionTime, setSessionTime] = useState<number>(0);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; createdAt: string; endedAt?: string; status: string }>>([]);

  // Refs for media elements
  const localCameraRef = useRef<HTMLVideoElement | null>(null);
  const localScreenRef = useRef<HTMLVideoElement | null>(null);
  const remoteCameraRef = useRef<HTMLVideoElement | null>(null);
  const remoteScreenRef = useRef<HTMLVideoElement | null>(null);

  // WebRTC & Media streams refs
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localCameraStreamRef = useRef<MediaStream | null>(null);
  const localStorageStreamRef = useRef<MediaStream | null>(null);

  // Check URL path on mount to see if guest is accessing /sessao/[id]
  useEffect(() => {
    const path = window.location.pathname;
    const match = path.match(/\/sessao\/([a-zA-Z0-9\-_]+)/);
    const params = new URLSearchParams(window.location.search);
    const queryId = params.get('session');

    const targetId = match ? match[1] : queryId;
    if (targetId) {
      setSessionId(targetId);
      setRole('guest');
      setSessionStatus('consent_pending');
    }
  }, []);

  // Initialize socket connection
  useEffect(() => {
    const newSocket = io();
    setSocket(newSocket);

    fetch('/api/sessions')
      .then(res => res.json())
      .then(data => setAuditLogs(data))
      .catch(() => {});

    return () => {
      newSocket.disconnect();
    };
  }, []);

  // Session timer
  useEffect(() => {
    let timer: any;
    if (sessionStatus === 'active') {
      timer = setInterval(() => {
        setSessionTime(prev => prev + 1);
      }, 1000);
    } else {
      setSessionTime(0);
    }
    return () => clearInterval(timer);
  }, [sessionStatus]);

  // Handle Host Session Creation
  const handleCreateSession = async () => {
    const newId = Math.random().toString(36).substring(2, 10).toUpperCase();
    setSessionId(newId);
    setSessionStatus('waiting');
    setRole('host');

    // Update browser URL without reload
    window.history.pushState({}, '', `/sessao/${newId}`);

    try {
      await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: newId })
      });
    } catch (e) {
      console.error(e);
    }

    if (socket) {
      socket.emit('join-room', { roomId: newId, role: 'host' });

      socket.off('peer-joined');
      socket.on('peer-joined', ({ role: peerRole }) => {
        if (peerRole === 'guest') {
          setSessionStatus('consent_pending');
        }
      });

      socket.off('session-consent');
      socket.on('session-consent', ({ accepted }) => {
        if (accepted) {
          setSessionStatus('active');
          setupWebRTCAsHost(newId);
        } else {
          setSessionStatus('rejected');
        }
      });

      socket.off('end-session');
      socket.on('end-session', () => {
        handleEndSession(false);
      });
    }
  };

  // Handle Guest Joining
  const handleJoinAsGuest = () => {
    if (!socket || !sessionId) return;
    socket.emit('join-room', { roomId: sessionId, role: 'guest' });

    socket.off('end-session');
    socket.on('end-session', () => {
      handleEndSession(false);
    });
  };

  // Guest Accept Consent & Start Media Capture
  const handleAcceptConsent = async () => {
    setErrorMsg('');
    try {
      // 1. Get Camera Stream
      let camStream: MediaStream | null = null;
      try {
        camStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: cameraFacing },
          audio: true
        });
        localCameraStreamRef.current = camStream;
        if (localCameraRef.current) {
          localCameraRef.current.srcObject = camStream;
        }
      } catch (err: any) {
        console.warn('Camera access error:', err);
        setHasCamera(false);
      }

      // 2. Get Screen Stream
      let screenStream: MediaStream | null = null;
      try {
        screenStream = await navigator.mediaDevices.getDisplayMedia({
          video: { displaySurface: 'monitor' },
          audio: true
        });
        localStorageStreamRef.current = screenStream;
        if (localScreenRef.current) {
          localScreenRef.current.srcObject = screenStream;
        }

        // Handle user stopping screen share via browser native UI bar
        screenStream.getVideoTracks()[0].onended = () => {
          handleEndSession(true);
        };
      } catch (err: any) {
        console.warn('Screen share error:', err);
        setHasScreen(false);
        if (!camStream) {
          throw new Error('É necessário permitir ao menos a Câmera ou a Tela para iniciar a sessão.');
        }
      }

      setSessionStatus('active');

      if (socket) {
        socket.emit('session-consent', { roomId: sessionId, accepted: true });
        setupWebRTCAsGuest(sessionId, camStream, screenStream);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Erro ao obter permissões de mídia do navegador.');
    }
  };

  const handleRejectConsent = () => {
    if (socket) {
      socket.emit('session-consent', { roomId: sessionId, accepted: false });
    }
    setSessionStatus('rejected');
  };

  // Toggle Camera Facing (Front / Back)
  const toggleCameraFacing = async () => {
    const newFacing = cameraFacing === 'user' ? 'environment' : 'user';
    setCameraFacing(newFacing);
    if (localCameraStreamRef.current) {
      localCameraStreamRef.current.getTracks().forEach(track => track.stop());
    }
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: newFacing },
        audio: true
      });
      localCameraStreamRef.current = camStream;
      if (localCameraRef.current) {
        localCameraRef.current.srcObject = camStream;
      }
      // Replace track in peer connection if active
      if (peerConnectionRef.current) {
        const senders = peerConnectionRef.current.getSenders();
        const videoSender = senders.find(s => s.track && s.track.kind === 'video');
        const newTrack = camStream.getVideoTracks()[0];
        if (videoSender && newTrack) {
          videoSender.replaceTrack(newTrack);
        }
      }
    } catch (e) {
      console.error(e);
    }
  };

  // WebRTC Setup as Host (Receiver)
  const setupWebRTCAsHost = (roomId: string) => {
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
    });
    peerConnectionRef.current = pc;

    let receivedStreamsCount = 0;
    pc.ontrack = (event) => {
      console.log('Received remote track:', event.track.kind, event.streams);
      const stream = event.streams[0];
      if (stream) {
        // Distinguish camera vs screen stream if multiple streams arrive
        if (event.track.kind === 'video') {
          if (!remoteCameraRef.current?.srcObject) {
            if (remoteCameraRef.current) remoteCameraRef.current.srcObject = stream;
          } else if (!remoteScreenRef.current?.srcObject) {
            if (remoteScreenRef.current) remoteScreenRef.current.srcObject = stream;
          }
        }
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && socket) {
        socket.emit('ice-candidate', { roomId, candidate: event.candidate });
      }
    };

    if (socket) {
      socket.on('offer', async ({ offer }) => {
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('answer', { roomId, answer });
      });

      socket.on('ice-candidate', async ({ candidate }) => {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (e) {
          console.error(e);
        }
      });
    }
  };

  // WebRTC Setup as Guest (Sender)
  const setupWebRTCAsGuest = (roomId: string, camStream: MediaStream | null, screenStream: MediaStream | null) => {
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
    });
    peerConnectionRef.current = pc;

    if (camStream) {
      camStream.getTracks().forEach(track => pc.addTrack(track, camStream));
    }
    if (screenStream) {
      screenStream.getTracks().forEach(track => pc.addTrack(track, screenStream));
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && socket) {
        socket.emit('ice-candidate', { roomId, candidate: event.candidate });
      }
    };

    if (socket) {
      socket.on('answer', async ({ answer }) => {
        await pc.setRemoteDescription(new RTCSessionDescription(answer));
      });

      socket.on('ice-candidate', async ({ candidate }) => {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (e) {
          console.error(e);
        }
      });
    }

    // Create Offer
    pc.createOffer().then(offer => {
      pc.setLocalDescription(offer);
      if (socket) {
        socket.emit('offer', { roomId, offer });
      }
    });
  };

  // End Session
  const handleEndSession = (notifyPeer = true) => {
    if (socket && sessionId && notifyPeer) {
      socket.emit('end-session', { roomId: sessionId });
    }

    // Stop local media streams
    if (localCameraStreamRef.current) {
      localCameraStreamRef.current.getTracks().forEach(t => t.stop());
      localCameraStreamRef.current = null;
    }
    if (localStorageStreamRef.current) {
      localStorageStreamRef.current.getTracks().forEach(t => t.stop());
      localStorageStreamRef.current = null;
    }

    if (peerConnectionRef.current) {
      peerConnectionRef.current.close();
      peerConnectionRef.current = null;
    }

    setSessionStatus('ended');
  };

  const copyLinkToClipboard = () => {
    const link = `${window.location.origin}/sessao/${sessionId}`;
    navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const formatTime = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const remSecs = secs % 60;
    return `${mins.toString().padStart(2, '0')}:${remSecs.toString().padStart(2, '0')}`;
  };

  return (
    <div 
      className="min-h-screen text-slate-100 flex flex-col font-sans selection:bg-indigo-500 selection:text-white bg-cover bg-center bg-fixed relative"
      style={{ backgroundImage: `url('/src/assets/images/spongebob_background_1797039793228.jpg')` }}
    >
      <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm pointer-events-none z-0"></div>
      <div className="relative z-10 flex flex-col min-h-screen">
      {/* Top Header */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur-md sticky top-0 z-50 px-4 py-3 flex items-center justify-between shadow-lg">
        <div className="flex items-center space-x-3 cursor-pointer" onClick={() => { setRole('home'); setSessionStatus('idle'); window.history.pushState({}, '', '/'); }}>
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-emerald-500 flex items-center justify-center shadow-lg shadow-indigo-500/20">
            <Shield className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="font-spongebob text-xl tracking-wide text-yellow-300 spongebob-text-shadow">
              Bob Esponja Calça Quadrada
            </h1>
            <p className="text-xs text-sky-200 font-cartoon">Suporte Oficial Fenda do Biquíni</p>
          </div>
        </div>

        <div className="flex items-center space-x-3">
          {sessionStatus === 'active' && (
            <div className="flex items-center space-x-2 bg-emerald-950/80 border border-emerald-500/30 px-3 py-1.5 rounded-full">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
              <span className="text-xs font-semibold text-emerald-400 tracking-wide uppercase flex items-center gap-1.5 font-cartoon">
                <Radio className="w-3.5 h-3.5" /> Ao Vivo • {formatTime(sessionTime)}
              </span>
            </div>
          )}
          <div className="hidden sm:flex items-center space-x-1.5 text-xs text-yellow-200 bg-sky-950/80 px-3 py-1.5 rounded-lg border border-sky-500/50 font-cartoon">
            <Lock className="w-3.5 h-3.5 text-yellow-400" />
            <span>P2P Fenda do Biquíni</span>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 max-w-5xl mx-auto w-full">
        {role === 'home' && (
          <div className="w-full max-w-2xl py-8 space-y-8 animate-fadeIn">
            <div className="text-center space-y-3">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-yellow-500/20 border border-yellow-500/40 text-yellow-300 text-xs font-bold font-cartoon">
                <Shield className="w-3.5 h-3.5" /> 100% Consentimento & Diversão Subaquática
              </div>
              <h2 className="text-3xl sm:text-5xl font-spongebob text-yellow-300 spongebob-text-shadow tracking-wider">
                Bob Esponja Calça Quadrada
              </h2>
              <p className="text-sky-100 text-sm sm:text-base max-w-lg mx-auto font-cartoon">
                Compartilhamento remoto seguro para suporte técnico e assistência rápida na Fenda do Biquíni. Nenhuma gravação em servidor — transmissão estritamente ao vivo e controlada pelo convidado.
              </p>
            </div>

            <div className="bg-sky-950/90 border border-yellow-500/30 rounded-2xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl space-y-6">
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-sky-900/60 border border-sky-700/50 space-y-2">
                  <div className="w-8 h-8 rounded-lg bg-yellow-500/20 text-yellow-300 flex items-center justify-center">
                    <Monitor className="w-4 h-4" />
                  </div>
                  <h3 className="font-bold text-yellow-200 text-sm font-spongebob">1. Gerar Sessão</h3>
                  <p className="text-xs text-sky-200 font-cartoon">Crie um link único instantâneo e envie para o usuário que precisa de suporte na Fenda do Biquíni.</p>
                </div>
                <div className="p-4 rounded-xl bg-sky-900/60 border border-sky-700/50 space-y-2">
                  <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-300 flex items-center justify-center">
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                  <h3 className="font-bold text-yellow-200 text-sm font-spongebob">2. Consentimento Ativo</h3>
                  <p className="text-xs text-sky-200 font-cartoon">O convidado visualiza exatamente o que será compartilhado e clica em Aceitar.</p>
                </div>
              </div>

              <button
                onClick={handleCreateSession}
                className="w-full py-4 px-6 rounded-xl bg-gradient-to-r from-yellow-500 to-amber-500 hover:from-yellow-400 hover:to-amber-400 text-slate-950 font-spongebob text-lg shadow-xl shadow-yellow-500/30 transition-all flex items-center justify-center space-x-2 group cursor-pointer"
              >
                <span>Criar Sessão - Fenda do Biquíni</span>
                <ChevronRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
              </button>
            </div>

            {/* Audit Log Preview */}
            {auditLogs.length > 0 && (
              <div className="bg-slate-900/40 border border-slate-800/80 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-2">
                    <Clock className="w-3.5 h-3.5" /> Histórico Recente de Sessões
                  </h4>
                  <span className="text-xs text-slate-500">{auditLogs.length} registradas</span>
                </div>
                <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                  {auditLogs.slice(-5).reverse().map((log, idx) => (
                    <div key={idx} className="flex items-center justify-between text-xs bg-slate-800/40 px-3 py-2 rounded-lg border border-slate-700/30">
                      <div className="flex items-center space-x-2">
                        <span className="font-mono text-indigo-400">#{log.id}</span>
                        <span className="text-slate-400">{new Date(log.createdAt).toLocaleTimeString()}</span>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                        log.status === 'active' ? 'bg-emerald-950 text-emerald-400 border border-emerald-500/30' :
                        log.status === 'rejected' ? 'bg-rose-950 text-rose-400 border border-rose-500/30' :
                        'bg-slate-800 text-slate-300'
                      }`}>
                        {log.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* HOST VIEW */}
        {role === 'host' && (
          <div className="w-full space-y-6">
            {sessionStatus === 'waiting' && (
              <div className="max-w-md mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-6 shadow-2xl">
                <div className="w-16 h-16 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 flex items-center justify-center mx-auto animate-pulse">
                  <RefreshCw className="w-8 h-8 animate-spin" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-xl font-bold">Aguardando Conexão...</h3>
                  <p className="text-sm text-slate-400">Envie o link abaixo para o usuário que fará o compartilhamento de tela e câmera.</p>
                </div>

                <div className="space-y-2 bg-slate-800/60 p-4 rounded-xl border border-slate-700/60">
                  <div className="text-xs text-slate-400 font-medium">Link da Sessão (#{sessionId})</div>
                  <div className="flex items-center space-x-2">
                    <input
                      type="text"
                      readOnly
                      value={`${window.location.origin}/sessao/${sessionId}`}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-300 select-all"
                    />
                    <button
                      onClick={copyLinkToClipboard}
                      className="bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 rounded-lg text-xs font-semibold flex items-center space-x-1.5 transition-colors shrink-0 cursor-pointer"
                    >
                      {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      <span>{copied ? 'Copiado!' : 'Copiar'}</span>
                    </button>
                  </div>
                </div>

                <button
                  onClick={() => { setRole('home'); setSessionStatus('idle'); }}
                  className="text-xs text-slate-400 hover:text-white underline cursor-pointer"
                >
                  Cancelar e voltar ao início
                </button>
              </div>
            )}

            {sessionStatus === 'consent_pending' && (
              <div className="max-w-md mx-auto bg-slate-900 border border-amber-500/30 rounded-2xl p-8 text-center space-y-6 shadow-2xl">
                <div className="w-16 h-16 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto animate-bounce">
                  <AlertCircle className="w-8 h-8" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-xl font-bold">Conectado! Aguardando Consentimento</h3>
                  <p className="text-sm text-slate-400">O convidado acessou o link e está visualizando a tela de solicitação de permissão.</p>
                </div>
              </div>
            )}

            {sessionStatus === 'rejected' && (
              <div className="max-w-md mx-auto bg-slate-900 border border-rose-500/30 rounded-2xl p-8 text-center space-y-6 shadow-2xl">
                <div className="w-16 h-16 rounded-full bg-rose-500/10 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto">
                  <XCircle className="w-8 h-8" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-xl font-bold">Solicitação Recusada</h3>
                  <p className="text-sm text-slate-400">O convidado recusou ou cancelou o compartilhamento nesta sessão.</p>
                </div>
                <button
                  onClick={() => { setRole('home'); setSessionStatus('idle'); }}
                  className="w-full py-3 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-sm font-semibold transition-colors cursor-pointer"
                >
                  Nova Sessão
                </button>
              </div>
            )}

            {sessionStatus === 'ended' && (
              <div className="max-w-md mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-6 shadow-2xl">
                <div className="w-16 h-16 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-xl font-bold">Sessão Encerrada</h3>
                  <p className="text-sm text-slate-400">A transmissão foi finalizada com segurança.</p>
                </div>
                <button
                  onClick={() => { setRole('home'); setSessionStatus('idle'); }}
                  className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-sm font-semibold transition-colors cursor-pointer"
                >
                  Voltar ao Início
                </button>
              </div>
            )}

            {sessionStatus === 'active' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between bg-slate-900 p-4 rounded-xl border border-slate-800">
                  <div className="flex items-center space-x-3">
                    <div className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse"></div>
                    <div>
                      <h3 className="font-semibold text-sm">Visualizando Transmissão Remota</h3>
                      <p className="text-xs text-slate-400">Sessão #{sessionId}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => handleEndSession(true)}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-semibold flex items-center space-x-2 transition-colors cursor-pointer shadow-lg shadow-rose-600/20"
                  >
                    <PhoneOff className="w-4 h-4" />
                    <span>Encerrar Sessão</span>
                  </button>
                </div>

                <div className="grid md:grid-cols-2 gap-4">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex flex-col shadow-2xl">
                    <div className="bg-slate-800/80 px-4 py-2.5 flex items-center justify-between border-b border-slate-700/50">
                      <span className="text-xs font-semibold flex items-center gap-1.5 text-slate-300">
                        <Monitor className="w-4 h-4 text-indigo-400" /> Tela Compartilhada
                      </span>
                    </div>
                    <div className="relative aspect-video bg-black flex items-center justify-center">
                      <video
                        ref={remoteScreenRef}
                        autoPlay
                        playsInline
                        className="w-full h-full object-contain"
                      />
                      {!remoteScreenRef.current?.srcObject && (
                        <div className="absolute inset-flex flex-col items-center justify-center text-slate-500 space-y-2">
                          <ScreenShare className="w-8 h-8 opacity-40 animate-pulse" />
                          <span className="text-xs">Aguardando stream de tela...</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex flex-col shadow-2xl">
                    <div className="bg-slate-800/80 px-4 py-2.5 flex items-center justify-between border-b border-slate-700/50">
                      <span className="text-xs font-semibold flex items-center gap-1.5 text-slate-300">
                        <Camera className="w-4 h-4 text-indigo-400" /> Câmera do Convidado
                      </span>
                    </div>
                    <div className="relative aspect-video bg-black flex items-center justify-center">
                      <video
                        ref={remoteCameraRef}
                        autoPlay
                        playsInline
                        className="w-full h-full object-contain"
                      />
                      {!remoteCameraRef.current?.srcObject && (
                        <div className="absolute inset-flex flex-col items-center justify-center text-slate-500 space-y-2">
                          <Video className="w-8 h-8 opacity-40 animate-pulse" />
                          <span className="text-xs">Aguardando stream de câmera...</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* GUEST VIEW */}
        {role === 'guest' && (
          <div className="w-full max-w-xl mx-auto space-y-6">
            {sessionStatus === 'consent_pending' && (
              <div className="bg-slate-900 border border-indigo-500/30 rounded-2xl p-6 sm:p-8 space-y-6 shadow-2xl backdrop-blur-xl">
                <div className="text-center space-y-3">
                  <div className="w-16 h-16 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 flex items-center justify-center mx-auto">
                    <Shield className="w-8 h-8" />
                  </div>
                  <h3 className="text-2xl font-bold">Solicitação de Acesso Remoto</h3>
                  <p className="text-slate-300 text-sm">
                    Um operador está solicitando acesso à sua <span className="font-semibold text-indigo-400">câmera</span> e <span className="font-semibold text-indigo-400">tela</span> para sessão de suporte (#{sessionId}).
                  </p>
                </div>

                <div className="bg-slate-800/50 rounded-xl p-4 border border-slate-700/50 space-y-3">
                  <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">O que será compartilhado:</h4>
                  <ul className="space-y-2 text-xs text-slate-300">
                    <li className="flex items-center space-x-2">
                      <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>Câmera frontal ou traseira (você pode alternar)</span>
                    </li>
                    <li className="flex items-center space-x-2">
                      <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>Sua tela inteira ou janela selecionada</span>
                    </li>
                    <li className="flex items-center space-x-2">
                      <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>Transmissão ao vivo P2P sem gravações ou armazenamento</span>
                    </li>
                  </ul>
                </div>

                {errorMsg && (
                  <div className="p-3 bg-rose-950/80 border border-rose-500/30 rounded-lg text-xs text-rose-300 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div className="flex space-x-3 pt-2">
                  <button
                    onClick={handleRejectConsent}
                    className="flex-1 py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-sm transition-colors border border-slate-700 cursor-pointer"
                  >
                    Recusar
                  </button>
                  <button
                    onClick={() => { handleJoinAsGuest(); handleAcceptConsent(); }}
                    className="flex-1 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm shadow-lg shadow-emerald-600/30 transition-colors cursor-pointer flex items-center justify-center space-x-2"
                  >
                    <Check className="w-4 h-4" />
                    <span>Aceitar e Compartilhar</span>
                  </button>
                </div>
              </div>
            )}

            {sessionStatus === 'active' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between bg-slate-900 p-4 rounded-xl border border-emerald-500/30 bg-emerald-950/20">
                  <div className="flex items-center space-x-3">
                    <span className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse"></span>
                    <div>
                      <h3 className="font-semibold text-sm text-emerald-400">Você está compartilhando ao vivo</h3>
                      <p className="text-xs text-slate-400">Sessão ativa (#{sessionId})</p>
                    </div>
                  </div>
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={toggleCameraFacing}
                      className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-xs font-semibold flex items-center space-x-1.5 transition-colors cursor-pointer border border-slate-700"
                    >
                      <Smartphone className="w-4 h-4" />
                      <span>Trocar Câmera</span>
                    </button>
                    <button
                      onClick={() => handleEndSession(true)}
                      className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-semibold flex items-center space-x-2 transition-colors cursor-pointer shadow-lg shadow-rose-600/20"
                    >
                      <PhoneOff className="w-4 h-4" />
                      <span>Encerrar</span>
                    </button>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex flex-col">
                    <div className="bg-slate-800/80 px-4 py-2.5 text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                      <Monitor className="w-4 h-4 text-indigo-400" /> Sua Tela (Local)
                    </div>
                    <div className="aspect-video bg-black flex items-center justify-center">
                      <video ref={localScreenRef} autoPlay playsInline muted className="w-full h-full object-contain" />
                    </div>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex flex-col">
                    <div className="bg-slate-800/80 px-4 py-2.5 text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                      <Camera className="w-4 h-4 text-indigo-400" /> Sua Câmera ({cameraFacing})
                    </div>
                    <div className="aspect-video bg-black flex items-center justify-center">
                      <video ref={localCameraRef} autoPlay playsInline muted className="w-full h-full object-contain" />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {sessionStatus === 'rejected' && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-6 shadow-2xl">
                <div className="w-16 h-16 rounded-full bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
                  <XCircle className="w-8 h-8" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-xl font-bold">Sessão Recusada</h3>
                  <p className="text-sm text-slate-400">Você recusou esta solicitação de suporte.</p>
                </div>
              </div>
            )}

            {sessionStatus === 'ended' && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-6 shadow-2xl">
                <div className="w-16 h-16 rounded-full bg-emerald-500/10 text-emerald-400 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-xl font-bold">Compartilhamento Encerrado</h3>
                  <p className="text-sm text-slate-400">A sessão foi finalizada com sucesso.</p>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Footer Info */}
      <footer className="border-t border-slate-800/60 py-4 px-4 text-center text-xs text-slate-500">
        SecureRemote • Conformidade com privacidade, sem salvamento de vídeos em servidores.
      </footer>
      </div>
    </div>
  );
}
