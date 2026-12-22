import React, { useEffect, useRef, useState } from 'react';
import { ChevronsDown, Pause } from 'lucide-react';

interface AutoScrollControllerProps {
  /** Kích hoạt tự động cuộn sau khi đã mở thiệp */
  active: boolean;
  /** Tốc độ cuộn tính bằng pixel / giây */
  speedPxPerSec?: number;
  /** Thời gian tạm dừng (ms) khi người dùng chạm tay hoặc tự cuộn */
  pauseDurationMs?: number;
  /** Độ trễ ban đầu (ms) sau khi mở thiệp trước khi bắt đầu cuộn */
  initialDelayMs?: number;
}

const SCROLL_KEYS = new Set([
  'ArrowDown',
  'ArrowUp',
  'PageDown',
  'PageUp',
  'Home',
  'End',
  ' ',
]);

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function hasOpenModal(): boolean {
  return Boolean(
    document.querySelector('[role="dialog"]:not(.cover-screen)') ||
      document.body.classList.contains('cover-is-open')
  );
}

export const AutoScrollController: React.FC<AutoScrollControllerProps> = ({
  active,
  speedPxPerSec = 42,
  pauseDurationMs = 4000,
  initialDelayMs = 1200,
}) => {
  const [userEnabled, setUserEnabled] = useState(true);
  const [isPaused, setIsPaused] = useState(true);
  const [reachedBottom, setReachedBottom] = useState(false);

  const buttonWrapperRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const resumeTimerRef = useRef<number | null>(null);
  const startTimerRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number | null>(null);
  const virtualYRef = useRef<number>(0);
  const isTouchingRef = useRef<boolean>(false);
  const pausedRef = useRef<boolean>(true);
  const userEnabledRef = useRef<boolean>(true);
  const reachedBottomRef = useRef<boolean>(false);

  useEffect(() => {
    userEnabledRef.current = userEnabled;
  }, [userEnabled]);

  useEffect(() => {
    pausedRef.current = isPaused;
  }, [isPaused]);

  useEffect(() => {
    reachedBottomRef.current = reachedBottom;
  }, [reachedBottom]);

  useEffect(() => {
    if (!active) {
      setIsPaused(true);
      setReachedBottom(false);
      return;
    }

    // Tôn trọng tùy chọn giảm chuyển động của hệ điều hành
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) {
      setUserEnabled(false);
      setIsPaused(true);
      return;
    }

    virtualYRef.current = window.scrollY;

    const clearResumeTimer = () => {
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = null;
      }
    };

    const scheduleResume = () => {
      clearResumeTimer();
      resumeTimerRef.current = window.setTimeout(() => {
        if (!userEnabledRef.current || isTouchingRef.current || reachedBottomRef.current) {
          return;
        }
        if (isEditableElement(document.activeElement) || hasOpenModal()) {
          scheduleResume();
          return;
        }
        virtualYRef.current = window.scrollY;
        lastFrameTimeRef.current = null;
        setIsPaused(false);
      }, pauseDurationMs);
    };

    const pauseTemporarily = () => {
      if (!userEnabledRef.current) return;
      setIsPaused(true);
      lastFrameTimeRef.current = null;
      scheduleResume();
    };

    const isInsideControl = (target: EventTarget | null) =>
      Boolean(
        buttonWrapperRef.current &&
          target instanceof Node &&
          buttonWrapperRef.current.contains(target)
      );

    const handleTouchStart = (e: TouchEvent) => {
      if (isInsideControl(e.target)) return;
      isTouchingRef.current = true;
      pauseTemporarily();
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (isInsideControl(e.target)) return;
      isTouchingRef.current = true;
      pauseTemporarily();
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (isInsideControl(e.target)) return;
      isTouchingRef.current = false;
      // Kiểm tra lại nếu người dùng vừa kéo lên khỏi cuối trang
      const maxScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      );
      if (window.scrollY < maxScroll - 24 && reachedBottomRef.current) {
        setReachedBottom(false);
      }
      pauseTemporarily();
    };

    const handleWheel = (e: WheelEvent) => {
      if (isInsideControl(e.target)) return;
      const maxScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      );
      if (e.deltaY < 0 && window.scrollY < maxScroll - 8 && reachedBottomRef.current) {
        setReachedBottom(false);
      }
      pauseTemporarily();
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (isInsideControl(e.target)) return;
      pauseTemporarily();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (SCROLL_KEYS.has(e.key) && !isEditableElement(e.target)) {
        pauseTemporarily();
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (isEditableElement(e.target)) {
        pauseTemporarily();
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        clearResumeTimer();
        setIsPaused(true);
        lastFrameTimeRef.current = null;
      } else if (userEnabledRef.current && !reachedBottomRef.current) {
        scheduleResume();
      }
    };

    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    window.addEventListener('wheel', handleWheel, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    window.addEventListener('keydown', handleKeyDown, { passive: true });
    window.addEventListener('focusin', handleFocusIn, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Bắt đầu tự cuộn nhẹ nhàng sau khi người xem kịp ngắm phần mở đầu
    startTimerRef.current = window.setTimeout(() => {
      if (userEnabledRef.current && !isTouchingRef.current && !hasOpenModal()) {
        virtualYRef.current = window.scrollY;
        lastFrameTimeRef.current = null;
        setIsPaused(false);
      }
    }, initialDelayMs);

    const step = (now: number) => {
      if (
        userEnabledRef.current &&
        !pausedRef.current &&
        !isTouchingRef.current &&
        !reachedBottomRef.current
      ) {
        if (isEditableElement(document.activeElement) || hasOpenModal()) {
          lastFrameTimeRef.current = null;
        } else {
          if (lastFrameTimeRef.current === null) {
            lastFrameTimeRef.current = now;
            virtualYRef.current = window.scrollY;
          } else {
            const dt = Math.min(64, Math.max(0, now - lastFrameTimeRef.current)) / 1000;
            lastFrameTimeRef.current = now;

            const maxScroll = Math.max(
              0,
              document.documentElement.scrollHeight - window.innerHeight
            );

            // Nếu người dùng hoặc trình duyệt vừa thay đổi vị trí cuộn đột ngột, đồng bộ lại virtualY
            if (Math.abs(window.scrollY - virtualYRef.current) > 20) {
              virtualYRef.current = window.scrollY;
            }

            if (virtualYRef.current >= maxScroll - 2) {
              setReachedBottom(true);
              setIsPaused(true);
            } else {
              virtualYRef.current = Math.min(
                maxScroll,
                virtualYRef.current + speedPxPerSec * dt
              );
              window.scrollTo({
                top: virtualYRef.current,
                behavior: 'instant' as ScrollBehavior,
              });
            }
          }
        }
      } else {
        lastFrameTimeRef.current = null;
      }

      rafRef.current = window.requestAnimationFrame(step);
    };

    rafRef.current = window.requestAnimationFrame(step);

    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (startTimerRef.current !== null) window.clearTimeout(startTimerRef.current);
      clearResumeTimer();
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchEnd);
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [active, initialDelayMs, pauseDurationMs, speedPxPerSec]);

  if (!active) return null;

  const isScrollingNow = userEnabled && !isPaused && !reachedBottom;

  const handleToggle = () => {
    if (isScrollingNow) {
      setUserEnabled(false);
      setIsPaused(true);
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = null;
      }
      return;
    }

    if (reachedBottom) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setReachedBottom(false);
      virtualYRef.current = 0;
      setUserEnabled(true);
      setIsPaused(true);
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
      }
      resumeTimerRef.current = window.setTimeout(() => {
        virtualYRef.current = window.scrollY;
        lastFrameTimeRef.current = null;
        setIsPaused(false);
      }, 900);
      return;
    }

    setUserEnabled(true);
    virtualYRef.current = window.scrollY;
    lastFrameTimeRef.current = null;
    setIsPaused(false);
  };

  return (
    <div ref={buttonWrapperRef} className="fixed bottom-6 left-6 z-[999]">
      <button
        type="button"
        onClick={handleToggle}
        title={isScrollingNow ? 'Tạm dừng tự cuộn' : 'Bật tự động cuộn'}
        aria-label={isScrollingNow ? 'Tạm dừng tự cuộn' : 'Bật tự động cuộn'}
        className="w-11 h-11 rounded-full bg-[#710001]/85 hover:bg-[#a3181a]/95 border border-[#e7c988] text-[#fff0e7] shadow-[0_8px_24px_rgba(0,0,0,0.35)] backdrop-blur-md flex items-center justify-center transition-all duration-200 hover:scale-105 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e7c988]"
      >
        {isScrollingNow ? (
          <Pause className="w-4 h-4 text-[#e7c988]" aria-hidden="true" />
        ) : (
          <ChevronsDown className="w-5 h-5 text-[#e7c988]" aria-hidden="true" />
        )}
      </button>
    </div>
  );
};
