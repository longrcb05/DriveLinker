import { useEffect, useRef, useState, useCallback } from "react";

export interface AIDetectResult {
    alertLevel: "NORMAL" | "YELLOW" | "ORANGE" | "RED";
    ear: number;
    mar: number;
    faceBox: [number, number, number, number] | null;
    reason: string;
    playSound: boolean;
}

export function useDriverAIDetector(plate: string, deviceCode = "WEB-CAM") {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null); // Canvas ẩn để nén ảnh
    const wsRef = useRef<WebSocket | null>(null);
    const intervalRef = useRef<number | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const isWaitingResponseRef = useRef(false);

    const [isRunning, setIsRunning] = useState(false);
    const [aiResult, setAiResult] = useState<AIDetectResult | null>(null);
    const [connectionStatus, setConnectionStatus] = useState<"idle" | "connecting" | "connected" | "error">("idle");

    const startMonitoring = useCallback(async () => {
        try {
            setConnectionStatus("connecting");

            // 1. Mở khóa âm thanh trên trình duyệt (quan trọng cho Mobile/Safari)
            if (!audioRef.current) {
                audioRef.current = new Audio("/sounds/alert.mp3");
            }
            audioRef.current.play().then(() => {
                audioRef.current?.pause();
                if (audioRef.current) audioRef.current.currentTime = 0;
            }).catch(() => { });

            // 2. Xin quyền Camera
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { width: 640, height: 480, facingMode: "user" },
                audio: false,
            });

            if (videoRef.current) {
                videoRef.current.srcObject = stream;
                await videoRef.current.play();
            }

            // 3. Kết nối WebSocket tới Hugging Face Space
            const sessionId = crypto.randomUUID();
            const wsBase = import.meta.env.VITE_AI_WS_URL; // wss://<user>-drivelinker-ai.hf.space/ws/detect
            const wsUrl = `${wsBase}?plate=${encodeURIComponent(plate)}&deviceCode=${encodeURIComponent(deviceCode)}&sessionId=${sessionId}`;

            const ws = new WebSocket(wsUrl);
            ws.binaryType = "arraybuffer";
            wsRef.current = ws;

            ws.onopen = () => {
                setConnectionStatus("connected");
                setIsRunning(true);

                // Gửi frame mỗi 160ms (~6 FPS), có cơ chế backpressure (chờ server trả lời xong mới gửi frame tiếp)
                intervalRef.current = window.setInterval(() => {
                    if (
                        ws.readyState === WebSocket.OPEN &&
                        videoRef.current &&
                        canvasRef.current &&
                        !isWaitingResponseRef.current
                    ) {
                        const ctx = canvasRef.current.getContext("2d");
                        if (!ctx) return;

                        canvasRef.current.width = 480;
                        canvasRef.current.height = 360;
                        ctx.drawImage(videoRef.current, 0, 0, 480, 360);

                        isWaitingResponseRef.current = true;
                        canvasRef.current.toBlob(
                            (blob) => {
                                if (blob && ws.readyState === WebSocket.OPEN) {
                                    ws.send(blob);
                                } else {
                                    isWaitingResponseRef.current = false;
                                }
                            },
                            "image/jpeg",
                            0.7
                        );
                    }
                }, 160);
            };

            ws.onmessage = (event) => {
                isWaitingResponseRef.current = false;
                const data: AIDetectResult = JSON.parse(event.data);
                setAiResult(data);

                if (data.playSound && audioRef.current) {
                    audioRef.current.play().catch(() => { });
                }
            };

            ws.onerror = () => setConnectionStatus("error");
            ws.onclose = () => {
                setConnectionStatus("idle");
                setIsRunning(false);
            };
        } catch (err) {
            console.error("Camera/WS error:", err);
            setConnectionStatus("error");
        }
    }, [plate, deviceCode]);

    const stopMonitoring = useCallback(() => {
        if (intervalRef.current) clearInterval(intervalRef.current);
        if (wsRef.current) wsRef.current.close();
        if (videoRef.current?.srcObject) {
            const tracks = (videoRef.current.srcObject as MediaStream).getTracks();
            tracks.forEach((t) => t.stop());
            videoRef.current.srcObject = null;
        }
        setIsRunning(false);
        setConnectionStatus("idle");
        setAiResult(null);
    }, []);

    useEffect(() => {
        return () => stopMonitoring();
    }, [stopMonitoring]);

    return { videoRef, canvasRef, isRunning, aiResult, connectionStatus, startMonitoring, stopMonitoring };
}