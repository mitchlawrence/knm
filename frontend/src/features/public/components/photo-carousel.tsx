import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { galleryPhotos } from '../data/gallery-photos'

const slideOffsets = [-1, 0, 1] as const

export default function PhotoCarousel() {
  const [activeIndex, setActiveIndex] = useState(0)

  const showPrevious = () => {
    setActiveIndex((index) => (index - 1 + galleryPhotos.length) % galleryPhotos.length)
  }

  const showNext = () => {
    setActiveIndex((index) => (index + 1) % galleryPhotos.length)
  }

  return (
    <div
      aria-label="Photos from life at Kanlungan ni Maria"
      aria-roledescription="carousel"
      className="relative mx-auto max-w-6xl"
      role="region"
    >
      <div className="relative mx-auto h-[21rem] max-w-5xl sm:h-[31rem]">
        {slideOffsets.map((offset) => {
          const photoIndex = (activeIndex + offset + galleryPhotos.length) % galleryPhotos.length
          const photo = galleryPhotos[photoIndex]
          const isActive = offset === 0

          return (
            <figure
              aria-hidden={!isActive}
              aria-label={`${photoIndex + 1} of ${galleryPhotos.length}: ${photo.caption}`}
              className="absolute top-1/2 aspect-[16/10] overflow-hidden rounded-[1.75rem] border border-white/70 bg-wine-950 shadow-[0_24px_70px_rgba(65,4,15,0.22)] transition-[transform,opacity,filter] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
              key={photo.src}
              role="group"
              aria-roledescription="slide"
              style={{
                left: `calc(50% + ${offset * 57}%)`,
                opacity: isActive ? 1 : 0.72,
                transform: `translate(-50%, -50%) scale(${isActive ? 1 : 0.78}) rotateY(${offset * -5}deg)`,
                transformOrigin: 'center',
                width: isActive ? 'min(84%, 760px)' : 'min(68%, 560px)',
                zIndex: isActive ? 2 : 1,
              }}
            >
              <img
                alt={photo.alt}
                className={`h-full w-full object-cover transition duration-700 ${
                  isActive ? 'scale-100' : 'scale-105 brightness-75'
                }`}
                loading="lazy"
                src={photo.src}
              />
              {isActive && (
                <figcaption className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-5 bg-gradient-to-t from-black/80 via-black/25 to-transparent px-5 pb-5 pt-20 text-white sm:px-8 sm:pb-7">
                  <span className="font-display text-xl sm:text-3xl">{photo.caption}</span>
                  <span className="shrink-0 rounded-full border border-white/40 bg-black/25 px-3 py-1 text-xs backdrop-blur sm:text-sm">
                    {photoIndex + 1} / {galleryPhotos.length}
                  </span>
                </figcaption>
              )}
            </figure>
          )
        })}
      </div>

      <button
        aria-label="Show previous photo"
        className="absolute left-0 top-1/2 z-10 grid size-11 -translate-y-1/2 place-items-center rounded-full border border-rose-100 bg-white text-wine-900 shadow-lg transition hover:scale-105 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900 sm:left-4 sm:size-12"
        onClick={showPrevious}
        type="button"
      >
        <ChevronLeft aria-hidden="true" size={22} />
      </button>
      <button
        aria-label="Show next photo"
        className="absolute right-0 top-1/2 z-10 grid size-11 -translate-y-1/2 place-items-center rounded-full border border-rose-100 bg-white text-wine-900 shadow-lg transition hover:scale-105 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900 sm:right-4 sm:size-12"
        onClick={showNext}
        type="button"
      >
        <ChevronRight aria-hidden="true" size={22} />
      </button>

      <div aria-label="Choose a photo" className="mt-4 flex flex-wrap justify-center gap-2" role="group">
        {galleryPhotos.map((photo, index) => (
          <button
            aria-current={index === activeIndex ? 'true' : undefined}
            aria-label={`Show photo ${index + 1}: ${photo.caption}`}
            className={`h-2.5 rounded-full transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-900 ${
              index === activeIndex ? 'w-8 bg-wine-900' : 'w-2.5 bg-rose-200 hover:bg-rose-700'
            }`}
            key={photo.src}
            onClick={() => setActiveIndex(index)}
            type="button"
          />
        ))}
      </div>
    </div>
  )
}
