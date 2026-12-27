import { Camera, RotateCcw, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

const JPEG_QUALITY = 0.92;

interface PhotoCaptureProps {
  value: Blob | null;
  onChange: (photo: Blob | null) => void;
}

/** Foto do rosto pela câmera ou por arquivo. A câmera desliga ao tirar a foto ou ao sair. */
export function PhotoCapture({ value, onChange }: PhotoCaptureProps) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);
  useEffect(() => {
    if (!stream) return;
    if (video.current) video.current.srcObject = stream;
    return () => stream.getTracks().forEach((track) => track.stop());
  }, [stream]);
  useEffect(() => {
    if (!value) return setPreview(null);
    const url = URL.createObjectURL(value);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);

  const openCamera = async () => {
    setProblem(null);
    onChange(null);
    try {
      const next = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 } } });
      if (mounted.current) setStream(next);
      else next.getTracks().forEach((track) => track.stop());
    } catch {
      setProblem("Não foi possível abrir a câmera. Envie um arquivo.");
    }
  };
  const shoot = () => {
    const source = video.current;
    if (!source?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = source.videoWidth;
    canvas.height = source.videoHeight;
    canvas.getContext("2d")?.drawImage(source, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (blob) onChange(blob);
        setStream(null);
      },
      "image/jpeg",
      JPEG_QUALITY,
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg border bg-muted">
        {stream ? (
          <video ref={video} autoPlay playsInline muted className="h-full w-full object-cover" aria-label="Câmera" />
        ) : preview ? (
          <img src={preview} alt="Foto escolhida" className="h-full w-full object-contain" />
        ) : (
          <p className="px-6 text-center text-sm text-muted-foreground">Uma pessoa só, de frente, com boa luz.</p>
        )}
      </div>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {stream ? (
          <Button type="button" className="gap-2" onClick={shoot}>
            <Camera className="h-4 w-4" aria-hidden="true" /> Tirar foto
          </Button>
        ) : (
          <Button type="button" variant="outline" className="gap-2" onClick={() => void openCamera()}>
            {value ? <RotateCcw className="h-4 w-4" aria-hidden="true" /> : <Camera className="h-4 w-4" aria-hidden="true" />}
            {value ? "Tirar outra" : "Abrir câmera"}
          </Button>
        )}
        <Button type="button" variant="outline" className="gap-2" onClick={() => input.current?.click()}>
          <Upload className="h-4 w-4" aria-hidden="true" /> Enviar arquivo
        </Button>
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label="Arquivo da foto"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setStream(null);
            setProblem(null);
            onChange(file);
          }}
        />
      </div>
    </div>
  );
}
