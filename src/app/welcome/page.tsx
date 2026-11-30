'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { Buildings, Percent, Bank, ArrowRight, type Icon } from '@phosphor-icons/react';

const slides: { id: number; icon: Icon; headline: string; subtext: string; stat: string; statLabel: string }[] = [
  {
    id: 1,
    icon: Buildings,
    headline: 'Company Registration',
    subtext: 'Remote formation options in the UAE, Bahrain, Hong Kong and Singapore. Foreign ownership limits depend on the activity.',
    stat: '6',
    statLabel: 'Jurisdictions',
  },
  {
    id: 2,
    icon: Percent,
    headline: 'Legal Tax Planning',
    subtext: 'Low or 0% rates apply only on conditions, such as qualifying or foreign-source income and genuine relocation. A nominee director gives privacy on the public registry; banks and authorities still see you as the owner.',
    stat: '0%',
    statLabel: 'Only if conditions are met',
  },
  {
    id: 3,
    icon: Bank,
    headline: 'Bank Account Applications',
    subtext: 'We prepare a complete and accurate application to regional banks and fintech providers. The bank or provider decides.',
    stat: 'KYC',
    statLabel: 'Checks always apply',
  },
];

export default function WelcomeCarouselPage() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [currentSlide, setCurrentSlide] = useState(0);

  const handleScroll = () => {
    if (scrollRef.current) {
      const scrollPosition = scrollRef.current.scrollLeft;
      const slideWidth = scrollRef.current.clientWidth;
      const newSlide = Math.round(scrollPosition / slideWidth);
      if (newSlide !== currentSlide) {
        setCurrentSlide(newSlide);
      }
    }
  };

  const scrollToSlide = (index: number) => {
    if (scrollRef.current) {
      const slideWidth = scrollRef.current.clientWidth;
      scrollRef.current.scrollTo({
        left: slideWidth * index,
        behavior: 'smooth'
      });
      setCurrentSlide(index);
    }
  };

  return (
    <main id="main-content" className="flex flex-col h-[100dvh] max-h-[100dvh] bg-[#FFFFFF] overflow-hidden max-w-md mx-auto select-none font-sans">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 flex overflow-x-auto overflow-y-hidden snap-x snap-mandatory scrollbar-hide no-scrollbar"
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
      >
        {slides.map((slide) => {
          const Icon = slide.icon;
          return (
            <div key={slide.id} className="min-w-full h-full flex flex-col items-center justify-center p-6 snap-center">
              <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-3xl bg-[#0A142F] text-[#F26522] flex items-center justify-center mb-6 shadow-[0_10px_25px_-5px_rgba(20,32,74,0.15)] transition-transform">
                <Icon size={52} weight="duotone" />
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold text-[#0F172A] font-heading mb-2.5 text-center tracking-tight">
                {slide.headline}
              </h2>
              <p className="text-sm text-[#334155] text-center max-w-xs mb-6 leading-relaxed">
                {slide.subtext}
              </p>
              <div className="inline-flex items-baseline gap-2 px-4 py-2 rounded-full bg-[#FEF1E9] border border-[#FDE4D3]">
                <span className="text-base font-bold text-[var(--orange-text)] font-mono">{slide.stat}</span>
                <span className="text-xs font-bold text-[var(--orange-text)] uppercase tracking-wider">{slide.statLabel}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="p-6 flex flex-col items-center bg-[#FFFFFF] border-t border-[#E2E8F0]">
        <div className="mb-2 flex">
          {slides.map((_, index) => (
            // The dot stays small; the button around it is a 44px target.
            <button
              key={index}
              type="button"
              onClick={() => scrollToSlide(index)}
              className="flex h-11 min-w-11 cursor-pointer items-center justify-center"
              aria-label={`Go to slide ${index + 1}`}
              aria-current={currentSlide === index ? 'step' : undefined}
            >
              <span className={`h-2 rounded-full transition-all duration-300 ${currentSlide === index ? 'w-8 bg-[var(--orange)]' : 'w-2 bg-[var(--border-strong)]'}`} />
            </button>
          ))}
        </div>

        <div className="w-full max-w-sm flex flex-col items-center gap-3">
          {currentSlide === slides.length - 1 ? (
            <>
              <Link
                href="/onboarding"
                className="btn btn-primary w-full"
              >
                Start guided setup <ArrowRight size={16} weight="bold" aria-hidden="true" />
              </Link>
              <Link
                href="/auth"
                className="inline-flex min-h-11 items-center text-sm font-semibold underline"
              >
                Already have an account? Sign in
              </Link>
            </>
          ) : (
            <button
              type="button"
              onClick={() => scrollToSlide(currentSlide + 1)}
              className="btn btn-primary w-full"
            >
              Next <ArrowRight size={16} weight="bold" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <style dangerouslySetInnerHTML={{__html: `
        .no-scrollbar::-webkit-scrollbar {
          display: none;
        }
      `}} />
    </main>
  );
}
