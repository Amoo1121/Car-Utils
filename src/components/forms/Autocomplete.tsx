import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from "react";

export type AutocompleteOption = {
  value: string;
  label: string;
  description?: string;
};

export type AutocompleteProps = {
  label: ReactNode;
  value: string;
  options: AutocompleteOption[];
  onChange: (value: string) => void;
  placeholder?: string;
};

export function Autocomplete({ label, value, options, onChange, placeholder }: AutocompleteProps) {
  const inputId = useId();
  const listId = `${inputId}-listbox`;
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    setActiveIndex(0);
  }, [options]);

  const showOptions = isOpen && options.length > 0;

  useEffect(() => {
    if (showOptions) document.getElementById(listId + "-" + activeIndex)?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, listId, showOptions]);

  function selectOption(option: AutocompleteOption) {
    onChange(option.value);
    setIsOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
    if (event.key === "Escape" && showOptions) {
      event.preventDefault();
      setIsOpen(false);
      return;
    }

    if (!options.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex((current) => showOptions ? Math.min(current + 1, options.length - 1) : 0);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex((current) => showOptions ? Math.max(current - 1, 0) : options.length - 1);
      return;
    }

    if (event.key === "Enter" && showOptions) {
      event.preventDefault();
      selectOption(options[activeIndex]);
    }
  }

  return (
    <div className="autocomplete-field">
      <label htmlFor={inputId}>{label}</label>
      <input
        aria-activedescendant={showOptions ? `${listId}-${activeIndex}` : undefined}
        aria-autocomplete="list"
        aria-controls={listId}
        aria-expanded={showOptions}
        autoComplete="off"
        id={inputId}
        placeholder={placeholder}
        role="combobox"
        value={value}
        onBlur={() => setIsOpen(false)}
        onChange={(event) => {
          onChange(event.target.value);
          setIsOpen(true);
        }}
        onFocus={() => setIsOpen(true)}
        onKeyDown={handleKeyDown}
      />
      {showOptions && (
        <div className="autocomplete-list" id={listId} role="listbox">
          {options.map((option, index) => (
            <button
              aria-selected={index === activeIndex}
              className={index === activeIndex ? "autocomplete-option active" : "autocomplete-option"}
              id={`${listId}-${index}`}
              key={option.value}
              role="option"
              tabIndex={-1}
              type="button"
              onClick={() => selectOption(option)}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(index)}
            >
              <span>{option.label}</span>
              {option.description && <small>{option.description}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
