import { Globe } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { languageName, languages, type Language } from '@/languages';

/** Pill button that picks one of the demo's languages. */
export function LanguageMenu({
  value,
  onChange,
}: {
  value: Language;
  onChange: (language: Language) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Language: ${languageName(value.tag)}`}
          className="flex h-10 shrink-0 items-center gap-1 rounded-full border ps-3 pe-4 text-sm font-bold hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring sm:h-12 sm:ps-4 sm:pe-6 sm:text-base"
        >
          <Globe className="size-5 sm:size-6" aria-hidden="true" />
          {languageName(value.tag)}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={value.tag}
          onValueChange={(tag) => {
            const next = languages.find((entry) => entry.tag === tag);
            if (next) onChange(next);
          }}
        >
          {languages.map(({ tag }) => (
            <DropdownMenuRadioItem key={tag} value={tag} lang={tag}>
              {languageName(tag)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
