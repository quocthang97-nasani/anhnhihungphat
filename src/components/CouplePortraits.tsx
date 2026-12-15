import React from 'react';
import { WeddingConfig } from '../types/wedding';

interface CouplePortraitsProps {
  config: WeddingConfig;
}

export const CouplePortraits: React.FC<CouplePortraitsProps> = ({ config }) => {
  const { portraits, couple } = config;

  if (!portraits.enabled) return null;

  const isBrideFirst = (couple.ceremonyType ?? 'vu_quy') === 'vu_quy';

  const groomFigure = (
    <figure className="welcome-portrait">
      <img
        alt={portraits.groomAlt || `Chú rể ${couple.groomFullName}`}
        loading="lazy"
        decoding="async"
        src={portraits.groomImageUrl || '/assets/groom-r9QlDkxI.jpg'}
        onError={(e) => {
          (e.target as HTMLImageElement).src = '/images/hero_wedding_couple_1793182915577.jpg';
        }}
      />
    </figure>
  );

  const brideFigure = (
    <figure className="welcome-portrait">
      <img
        alt={portraits.brideAlt || `Cô dâu ${couple.brideFullName}`}
        loading="lazy"
        decoding="async"
        src={portraits.brideImageUrl || '/assets/bride-C0JeWkiv.jpg'}
        onError={(e) => {
          (e.target as HTMLImageElement).src = '/images/story_wedding_prewedding_1793182916346.jpg';
        }}
      />
    </figure>
  );

  return (
    <section className="welcome-section" aria-labelledby="welcome-title">
      <h2 id="welcome-title" className="visually-hidden">
        Chân dung cô dâu và chú rể
      </h2>

      <img
        className="welcome-floral"
        alt=""
        aria-hidden="true"
        src={portraits.floralImageUrl || '/assets/floral-sprig-BhEAsx2y.png'}
        onError={(e) => {
          (e.target as HTMLElement).style.display = 'none';
        }}
      />

      <div className="welcome-pair">
        {isBrideFirst ? brideFigure : groomFigure}
        {isBrideFirst ? groomFigure : brideFigure}
      </div>

      <p className="welcome-verse">{portraits.verse}</p>
    </section>
  );
};
