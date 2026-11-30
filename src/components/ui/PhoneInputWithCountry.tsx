'use client';

import React, { useState, useEffect, useRef } from 'react';
import { CaretDown, MagnifyingGlass, Check } from '@phosphor-icons/react';
import { COUNTRIES, Country, findCountryByDialCode } from '@/lib/countries';

interface PhoneInputWithCountryProps {
  id?: string;
  value: string;
  onChange: (fullNumber: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

export default function PhoneInputWithCountry({
  id = 'phone-input',
  value,
  onChange,
  placeholder = '50 123 4567',
  disabled = false,
  className = '',
}: PhoneInputWithCountryProps) {
  // Default to UAE (+971)
  const defaultCountry = COUNTRIES.find((c) => c.code === 'AE') || COUNTRIES[0];
  const [selectedCountry, setSelectedCountry] = useState<Country>(defaultCountry);
  const [nationalNumber, setNationalNumber] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Sync internal state if value is initialized or modified externally
  useEffect(() => {
    if (!value) {
      setNationalNumber('');
      return;
    }
    const matched = findCountryByDialCode(value);
    if (matched) {
      setSelectedCountry(matched);
      const rawNumber = value.slice(matched.dialCode.length).trim();
      setNationalNumber(rawNumber);
    } else {
      setNationalNumber(value.replace(/^\+/, ''));
    }
  }, [value]);

  // Click outside to close dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleCountrySelect = (country: Country) => {
    setSelectedCountry(country);
    setIsOpen(false);
    setSearchQuery('');
    const full = `${country.dialCode}${nationalNumber.replace(/\D/g, '')}`;
    onChange(full);
  };

  const handleNumberChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const clean = e.target.value.replace(/[^\d\s-]/g, '');
    setNationalNumber(clean);
    const digitsOnly = clean.replace(/\D/g, '');
    const full = digitsOnly ? `${selectedCountry.dialCode}${digitsOnly}` : '';
    onChange(full);
  };

  const filteredCountries = COUNTRIES.filter(
    (c) =>
      c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.dialCode.includes(searchQuery) ||
      c.code.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className={`relative flex items-center ${className}`} ref={dropdownRef}>
      {/* Country Code Trigger Button */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => setIsOpen(!isOpen)}
        className="flex h-12 shrink-0 cursor-pointer items-center gap-1.5 rounded-l-[var(--radius-sm)] border border-r-0 border-[var(--border)] bg-[var(--surface-alt)] px-3 text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-60"
        aria-label={`Country code ${selectedCountry.dialCode}, change`}
        aria-expanded={isOpen}
      >
        <span className="text-base leading-none">{selectedCountry.flag}</span>
        <span className="font-mono">{selectedCountry.dialCode}</span>
        <CaretDown className="w-3 h-3 text-[var(--text-tertiary)]" />
      </button>

      {/* National Phone Number Input */}
      <input
        id={id}
        type="tel"
        value={nationalNumber}
        onChange={handleNumberChange}
        placeholder={placeholder}
        disabled={disabled}
        className="h-12 w-full min-w-0 rounded-r-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-3 font-mono text-base text-[var(--text)] focus:border-[var(--blue)] focus:outline-2 focus:outline-[var(--blue)]"
      />

      {/* Searchable Country Code Dropdown */}
      {isOpen && (
        <div className="absolute top-full left-0 z-50 mt-1 flex max-h-72 w-72 max-w-full flex-col overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] shadow-xl animate-in fade-in zoom-in-95 duration-150">
          {/* Search Header */}
          <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-alt)] px-2">
            <MagnifyingGlass className="w-4 h-4 shrink-0 text-[var(--text-tertiary)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search country or code..."
              aria-label="Search country or code"
              className="h-11 w-full bg-transparent text-base text-[var(--text)]"
              autoFocus
            />
          </div>

          {/* List of Countries */}
          <div className="flex-1 overflow-y-auto">
            {filteredCountries.length > 0 ? (
              filteredCountries.map((country) => {
                const isSelected = selectedCountry.code === country.code;
                return (
                  <button
                    key={country.code}
                    type="button"
                    onClick={() => handleCountrySelect(country)}
                    aria-pressed={isSelected}
                    className={`flex min-h-11 w-full cursor-pointer items-center justify-between px-3 text-left text-sm text-[var(--text)] hover:bg-[var(--surface-hover)] ${
                      isSelected ? 'bg-[var(--blue-lt)] font-bold' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      <span className="text-base">{country.flag}</span>
                      <span className="truncate">{country.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 ml-2">
                      <span className="font-mono text-xs text-[var(--text-tertiary)]">{country.dialCode}</span>
                      {isSelected && <Check className="w-4 h-4 text-[var(--blue)]" />}
                    </div>
                  </button>
                );
              })
            ) : (
              <div className="p-4 text-center text-sm text-[var(--text-tertiary)]">No country found</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
