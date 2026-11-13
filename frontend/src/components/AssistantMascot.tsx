import { useId } from "react";
import "../styles/AssistantMascot.css";

export type MascotEmotion = "idle" | "thinking" | "answering" | "error";

interface AssistantMascotProps {
  emotion?: MascotEmotion;
}

export default function AssistantMascot({ emotion = "idle" }: AssistantMascotProps) {
  const id = useId().replace(/:/g, "");

  return (
    <svg
      className="chat-mascot"
      data-emotion={emotion}
      width="56"
      height="23"
      viewBox="0 0 200 80"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={`${id}-red-half`}>
          <rect x="50" y="34" width="100" height="34" />
        </clipPath>

        <clipPath id={`${id}-side-crop`}>
          <rect x="0" y="0" width="200" height="68" />
        </clipPath>
      </defs>

      <g className="chat-mascot-head">
        <g clipPath={`url(#${id}-side-crop)`}>
          <g transform="rotate(-22 36 69)">
            <path
              d="M70 46 H80 V57 A5 5 0 0 1 75 62 A5 5 0 0 1 70 57 Z"
              fill="#E84F4F"
            />
            <path
              className="chat-mascot-ear-tip chat-mascot-ear-tip--left"
              d="M70 46 V35 A5 5 0 0 1 75 30 A5 5 0 0 1 80 35 V46 Z"
              fill="#E84F4F"
            />
          </g>

          <g transform="rotate(22 164 69)">
            <path
              d="M120 46 H130 V57 A5 5 0 0 1 125 62 A5 5 0 0 1 120 57 Z"
              fill="#E84F4F"
            />
            <path
              className="chat-mascot-ear-tip chat-mascot-ear-tip--right"
              d="M120 46 V35 A5 5 0 0 1 125 30 A5 5 0 0 1 130 35 V46 Z"
              fill="#E84F4F"
            />
          </g>
        </g>

        <ellipse
          cx="100"
          cy="68"
          rx="50"
          ry="34"
          fill="#E84F4F"
          clipPath={`url(#${id}-red-half)`}
        />

        <path d="M60 65 Q100 10 140 65 Z" fill="#151515">
          {emotion === "idle" && (
            <animate
              attributeName="d"
              values="
                M60 65 Q100 10 140 65 Z;
                M60 65 Q110 10 140 65 Z;
                M60 65 Q100 10 140 65 Z;
                M60 65 Q90 10 140 65 Z;
                M60 65 Q100 10 140 65 Z
              "
              keyTimes="0;0.25;0.5;0.75;1"
              keySplines="
                0.42 0 0.58 1;
                0.42 0 0.58 1;
                0.42 0 0.58 1;
                0.42 0 0.58 1
              "
              calcMode="spline"
              dur="6s"
              repeatCount="indefinite"
            />
          )}
        </path>

        <g transform="rotate(180 100 85)">
          <g className="chat-mascot-eye-wrap chat-mascot-eye-wrap--left">
            <ellipse
              className="chat-mascot-eye"
              cx="85"
              cy="116"
              rx="5"
              ry="7"
              fill="#FFFFFF"
            />
          </g>

          <g className="chat-mascot-eye-wrap chat-mascot-eye-wrap--center">
            <ellipse
              className="chat-mascot-eye"
              cx="100"
              cy="116"
              rx="5"
              ry="7"
              fill="#FFFFFF"
            />
          </g>

          <g className="chat-mascot-eye-wrap chat-mascot-eye-wrap--right">
            <ellipse
              className="chat-mascot-eye"
              cx="115"
              cy="116"
              rx="5"
              ry="7"
              fill="#FFFFFF"
            />
          </g>
        </g>
      </g>
    </svg>
  );
}
