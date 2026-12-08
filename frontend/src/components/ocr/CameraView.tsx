"use client";

import { Camera } from "lucide-react";
import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { frameQuad, type CameraDeps } from "@/lib/ocr/camera";
import type { PixelImage } from "@/lib/ocr/pixels";
import { Button, buttonClass } from "../ui/Button";

interface CameraViewProps {
  camera: CameraDeps;
  onCapture: (image: PixelImage) => void;
  /** ทางสำรอง: ถ่ายด้วยกล้องของเครื่อง (มีแฟลช/โฟกัสเต็มความสามารถ) */
  onFile: (file: File) => void;
  onCancel: () => void;
}

/** ภาพสดจากกล้องหลัง มีกรอบเล็ง 4:3 ให้วางจอเครื่องให้พอดี — ปิดกล้องทันทีเมื่อออกจากหน้านี้ */
export function CameraView({ camera, onCapture, onFile, onCancel }: CameraViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const fileId = useId();

  useEffect(() => {
    let stream: MediaStream | null = null;
    let closed = false;
    const stop = () => stream?.getTracks().forEach((t) => t.stop());
    void (async () => {
      try {
        stream = await camera.open();
        if (closed) return stop(); // ปิดหน้าไปก่อนกล้องเปิดเสร็จ
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
      } catch {
        if (!closed) setFailed(true);
      }
    })();
    return () => {
      closed = true;
      stop();
    };
  }, [camera]);

  const measure = () => {
    const v = videoRef.current;
    if (v && v.videoWidth > 0) setSize({ w: v.videoWidth, h: v.videoHeight });
  };

  function capture() {
    const video = videoRef.current;
    if (!video) return;
    try {
      onCapture(camera.grab(video));
    } catch {
      setFailed(true);
    }
  }

  function onChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) onFile(file);
  }

  const frame = size ? frameQuad(size.w, size.h) : null;

  return (
    <div className="flex flex-col gap-3">
      {failed ? (
        <p role="alert" className="rounded-control border border-warn bg-warn-soft px-3.5 py-2.5 text-warn">
          เปิดกล้องในแอปไม่ได้ (อาจยังไม่ได้อนุญาตให้ใช้กล้อง) ใช้กล้องของเครื่องแทนได้
        </p>
      ) : (
        <>
          <p>ให้ขอบจอเครื่องพอดีกับกรอบ ถือกล้องให้ตรง ไม่เอียง และเลี่ยงแสงสะท้อน</p>
          <div className="relative mx-auto w-fit max-w-full overflow-hidden rounded-control bg-black">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              aria-label="ภาพจากกล้อง"
              onLoadedMetadata={measure}
              onResize={measure}
              className="block max-h-[60dvh] max-w-full"
            />
            {frame && size && (
              <div
                aria-hidden
                data-testid="aim-frame"
                className="pointer-events-none absolute border-2 border-white/70 shadow-[0_0_0_9999px_rgb(0_0_0/0.5)]"
                style={{
                  left: `${(frame[0].x / size.w) * 100}%`,
                  top: `${(frame[0].y / size.h) * 100}%`,
                  width: `${((frame[1].x - frame[0].x) / size.w) * 100}%`,
                  height: `${((frame[3].y - frame[0].y) / size.h) * 100}%`,
                }}
              >
                {["-left-0.5 -top-0.5 border-l-4 border-t-4", "-right-0.5 -top-0.5 border-r-4 border-t-4", "-bottom-0.5 -right-0.5 border-b-4 border-r-4", "-bottom-0.5 -left-0.5 border-b-4 border-l-4"].map((c) => (
                  <span key={c} className={`absolute size-7 border-white ${c}`} />
                ))}
              </div>
            )}
          </div>
          <Button onClick={capture} disabled={!size}>
            <Camera aria-hidden size={20} />
            {size ? "ถ่าย" : "กำลังเปิดกล้อง…"}
          </Button>
        </>
      )}
      <div>
        <input id={fileId} type="file" accept="image/*" capture="environment" onChange={onChange} className="sr-only peer" />
        <label htmlFor={fileId} className={buttonClass(failed ? "secondary" : "ghost", true, "cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary")}>
          ใช้กล้องของเครื่อง
        </label>
      </div>
      <Button variant="ghost" onClick={onCancel}>
        ยกเลิก
      </Button>
    </div>
  );
}
