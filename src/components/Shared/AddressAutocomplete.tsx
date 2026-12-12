import { useEffect, useRef, useState } from 'react';
import { MapPin } from 'lucide-react';
import { supabase } from '../../lib/supabase';

// Declare google maps types
declare global {
  interface Window {
    google: any;
  }
}

type AddressParts = { city?: string | null; state?: string | null; zip?: string | null };

export function AddressMapLink({ address, city, state, zip }: AddressParts & { address?: string | null }) {
  if (!address?.trim()) return null;
  const query = [address, city, state, zip].map(part => part?.trim()).filter(Boolean).join(', ');
  return (
    <a
      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`}
      target="_blank"
      rel="noopener noreferrer"
      title="Open address in Google Maps"
      aria-label="Open address in Google Maps"
      className="inline-flex shrink-0 items-center justify-center rounded p-2 text-blue-500 hover:bg-blue-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500"
    >
      <MapPin className="h-5 w-5" aria-hidden="true" />
    </a>
  );
}

interface AddressAutocompleteProps {
  value: string;
  onChange: (value: string, addressComponents?: {
    city?: string;
    state?: string;
    zip?: string;
  }) => void;
  placeholder?: string;
  className?: string;
  required?: boolean;
  maxLength?: number;
  id?: string;
  disabled?: boolean;
  /** Full formatted address for forms that store a single address field. */
  fullAddress?: boolean;
  /** Companion address fields for the optional Google Maps link. */
  mapAddress?: AddressParts;
}

export function AddressAutocomplete({
  value,
  onChange,
  placeholder = 'Enter address',
  className = '',
  required = false,
  maxLength,
  id,
  disabled = false,
  fullAddress = false,
  mapAddress
}: AddressAutocompleteProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const fullAddressRef = useRef(fullAddress);
  fullAddressRef.current = fullAddress;
  const [isScriptLoaded, setIsScriptLoaded] = useState(false);
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    loadApiKey();
  }, []);

  async function loadApiKey() {
    try {
      const platformKey = import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY?.trim();
      if (platformKey) { setApiKey(platformKey); return; }
      // Transitional fallback until the platform browser credential is deployed.
      const { data, error } = await supabase
        .from('company_settings')
        .select('google_maps_api_key')
        .maybeSingle();

      if (error) {
        console.error('AddressAutocomplete: Error loading API key:', error);
        setHasError(true);
        return;
      }

      if (data?.google_maps_api_key) {
        console.log('AddressAutocomplete: API key loaded successfully');
        setApiKey(data.google_maps_api_key);
      } else {
        console.warn('AddressAutocomplete: No API key found in settings');
        setHasError(true);
      }
    } catch (error) {
      console.error('AddressAutocomplete: Error loading Google Maps API key:', error);
      setHasError(true);
    }
  }

  useEffect(() => {
    if (!apiKey) return;

    // Check if already loaded
    if (window.google?.maps?.places?.Autocomplete) {
      setIsScriptLoaded(true);
      return;
    }

    const existingScript = document.querySelector(
      `script[src*="maps.googleapis.com"]`
    );

    let checkInterval: NodeJS.Timeout | null = null;
    let timeoutId: NodeJS.Timeout | null = null;

    const waitForGoogleMaps = () => {
      // Wait for google.maps.places to be available
      checkInterval = setInterval(() => {
        if (window.google?.maps?.places?.Autocomplete) {
          if (checkInterval) clearInterval(checkInterval);
          if (timeoutId) clearTimeout(timeoutId);
          setIsScriptLoaded(true);
        }
      }, 100);

      // Timeout after 10 seconds
      timeoutId = setTimeout(() => {
        if (checkInterval) clearInterval(checkInterval);
        console.error('Google Maps Places API failed to load within 10 seconds');
        setHasError(true);
      }, 10000);
    };

    if (existingScript) {
      waitForGoogleMaps();
      return () => {
        if (checkInterval) clearInterval(checkInterval);
        if (timeoutId) clearTimeout(timeoutId);
      };
    }

    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=geometry,places`;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', waitForGoogleMaps);
    script.addEventListener('error', () => {
      console.error('Failed to load Google Maps script');
      setHasError(true);
    });
    document.head.appendChild(script);

    return () => {
      script.removeEventListener('load', waitForGoogleMaps);
      if (checkInterval) clearInterval(checkInterval);
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [apiKey]);

  useEffect(() => {
    const inputElement = inputRef.current;
    if (!isScriptLoaded || !inputElement || hasError || !window.google?.maps?.places?.Autocomplete) return;
    try {
      // Create autocomplete
      const autocomplete = new window.google.maps.places.Autocomplete(inputElement, {
        fields: ['address_components', 'formatted_address'],
        types: ['address'],
        componentRestrictions: { country: 'us' }
      });

      // Handle place selection
      const handlePlaceChanged = () => {
        const place = autocomplete.getPlace();

        if (!place.address_components) {
          return;
        }

        let streetNumber = '';
        let route = '';
        let city = '';
        let state = '';
        let zip = '';
        let zipSuffix = '';
        let fallbackCity = '';

        place.address_components.forEach((component: { long_name: string; short_name: string; types: string[] }) => {
          const types = component.types;

          if (types.includes('street_number')) {
            streetNumber = component.long_name;
          }
          if (types.includes('route')) {
            route = component.long_name;
          }
          if (types.includes('locality')) {
            city = component.long_name;
          }
          if (types.includes('sublocality_level_1') || types.includes('postal_town')) {
            fallbackCity = component.long_name;
          }
          if (types.includes('administrative_area_level_1')) {
            state = component.short_name;
          }
          if (types.includes('postal_code')) {
            zip = component.long_name;
          }
          if (types.includes('postal_code_suffix')) {
            zipSuffix = component.long_name;
          }
        });

        city ||= fallbackCity;
        if (zip && zipSuffix) zip = `${zip}-${zipSuffix}`;
        const streetAddress = `${streetNumber} ${route}`.trim();
        const street = streetAddress || (place.formatted_address?.split(',')[0] || '');
        const finalAddress = fullAddressRef.current
          ? (place.formatted_address || [street, city, state, zip].filter(Boolean).join(', '))
          : street;



        inputElement.value = finalAddress;
        onChangeRef.current(finalAddress, {
          city: city || undefined,
          state: state || undefined,
          zip: zip || undefined
        });
      };

      const listener = autocomplete.addListener('place_changed', handlePlaceChanged);

      return () => {
        listener.remove();
        autocomplete.unbindAll?.();
      };
    } catch (error) {
      console.error('Error creating place autocomplete:', error);
      setHasError(true);
    }
  }, [isScriptLoaded, hasError]);

  const input = (
    <input
      ref={inputRef}
      id={id}
      disabled={disabled}
      type="text"
      value={value || ''}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      className={className}
      required={required}
      maxLength={maxLength}
      autoComplete="street-address"
    />
  );
  return mapAddress !== undefined ? (
    <div className="flex min-w-0 items-center gap-1">
      <div className="min-w-0 flex-1">{input}</div>
      <AddressMapLink address={value} {...mapAddress} />
    </div>
  ) : input;
}
