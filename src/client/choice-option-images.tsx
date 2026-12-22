import type { ChoiceOptionImage, ChoiceSlide } from "../shared/model";
import { imageUrl } from "./image-poll";

export type OptionImageSource = (imageId: string) => string;

export function OptionPhoto({ image, source = imageUrl }: { image?: ChoiceOptionImage; source?: OptionImageSource }) {
  if (!image) return null;
  return <img className="choice-option-photo" src={source(image.imageId)} alt={image.imageAlt} decoding="async" />;
}

export function ChoiceOptionGallery({ slide, source }: { slide: ChoiceSlide; source?: OptionImageSource }) {
  if (!slide.optionImages?.length) return null;
  return <ul className="choice-option-gallery" role="list" aria-label="Antwortoptionen">
    {slide.options.map((label, index) => <li key={index}>
      <OptionPhoto image={slide.optionImages?.find(({ option }) => option === index)} source={source} />
      <span>{label}</span>
    </li>)}
  </ul>;
}
