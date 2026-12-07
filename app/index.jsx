// NEXUS NEON GLASS 2.8.11 — original translucent console-library UI.
// Version 2.8.11: separate PS4/PS5 metadata sources in the same DLPSGames library.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppRegistry, FocusScope, Power, ScrollView, Text, View, VirtualList, Image} from '@ps5-react/core';
import * as Core from '@ps5-react/core';
import {CATALOG_TOP,CATALOG_SORT,CATALOG_GRID,catalogNavigationAction} from './src/ui/catalog-navigation.js';
import {createRuntime} from './src/runtime.js';
import {withHomebrewRuntime,HOMEBREW_SOURCE_ID} from './src/catalog/homebrew.js';
import {fmtBytes, fmtEta, fmtSpeed, filenameFromUrl} from './src/utils/format.js';
import {packagesForEntry, enqueuePackage, enqueueDirectFile} from './src/downloads/packages.js';
import {dreamwebSourceOptions} from './src/downloads/dreamweb.js';
import {mirrorOptions} from './src/downloads/reviewed-mirrors.js';
import {desktopPreviewTarget,queueDesktopPreview} from './src/downloads/preview-download.js';
import {displayMetadata,downloadCoverIndex,resolveDownloadCover,formatDownloadTime} from './src/downloads/presentation.js';
import {isDownloadRoot,displayDownloadPath,chooseDownloadDrive,downloadTargets} from './src/storage/destination.js';
import {canFetchGameDetails, fetchGameDetails} from './src/catalog/details.js';
import {comparePublished} from './src/catalog/publication-date.js';
import {librarySources,librarySyncTargets,libraryCategories,libraryRows,libraryStamp} from './src/catalog/library-groups.js';
import iconCatalog from './assets/nexus-icon-catalog.png';
import iconDownloads from './assets/nexus-icon-downloads.png';
import iconStorage from './assets/nexus-icon-storage.png';
import iconSettings from './assets/nexus-icon-settings.png';
import arrowPrevious from './assets/nexus-arrow-left.png';
import arrowNext from './assets/nexus-arrow-right.png';
import waveTop from './assets/nexus-neon-wave-top.png';
import waveBottom from './assets/nexus-neon-wave-bottom.png';

const TABS = ['Catalog', 'Downloads', 'Storage', 'Settings'];
const NAV_ICONS = [iconCatalog, iconDownloads, iconStorage, iconSettings];
const DESCRIPTIONS = ['Explore your game library', 'Manage your download queue', 'Choose your destination drive', 'Manage connections and sources'];
const CONNECTIONS = [1, 4, 8, 16, 32];
const RATES = [0, 5, 10, 20, 50];
const SOURCES = ['Pippo', 'DLPSGames', 'Homebrew'];
const SORTS = ['title', 'published', 'updated', 'size'];
const SORT_LABELS = {title: 'A-Z', published: 'Date added', updated: 'Updated', size: 'Size'};

// Native engine animation, no JS per-frame state updates.
// Fall back to the original View on framework versions without motion.
const MotionView = Core.motion && Core.motion.View ? Core.motion.View : View;
const supportsMotion = MotionView !== View;
const focusTransition = {type: 'tween', duration: 0.18, ease: 'easeOut'};
const focusMotion = supportsMotion ? {
  initial: false, animate: {y: 0},
  whileFocus: {y: -2}, whilePress: {y: 0},
  transition: focusTransition,
} : {};
const cardMotion = supportsMotion ? {
  initial: false, animate: {y: 0},
  whileFocus: {y: -4}, whilePress: {y: -1},
  transition: {type: 'tween', duration: 0.20, ease: 'easeOut'},
} : {};
const navigationMotion = supportsMotion ? {
  initial: false, animate: {x: 0},
  whileFocus: {x: 3}, whilePress: {x: 1},
  transition: focusTransition,
} : {};
const headingMotion = supportsMotion ? {
  initial: {x: 8, opacity: 0.65}, animate: {x: 0, opacity: 1},
  transition: {type: 'tween', duration: 0.25, ease: 'easeOut'},
} : {};
const navLabelMotion = supportsMotion ? {
  initial: {x: -12, opacity: 0}, animate: {x: 0, opacity: 1},
  transition: {type: 'tween', duration: 0.22, ease: 'easeOut'},
} : {};
const detailMotion = supportsMotion ? {
  initial: {x: 12}, animate: {x: 0},
  transition: {type: 'tween', duration: 0.26, ease: 'easeOut'},
} : {};

// Two small pre-rendered wave ribbons, translated independently by the native
// motion engine. No per-frame JavaScript, no remote textures, no fullscreen fade.
const topWaveMotion = supportsMotion ? {
  initial: {x: -50, y: -8}, animate: {x: 24, y: 8},
  transition: {type: 'tween', duration: 12, ease: 'easeInOut', repeat: Infinity, repeatType: 'reverse'},
} : {};
const bottomWaveMotion = supportsMotion ? {
  initial: {x: 32, y: 8}, animate: {x: -46, y: -10},
  transition: {type: 'tween', duration: 16, ease: 'easeInOut', repeat: Infinity, repeatType: 'reverse'},
} : {};

function NeonWaves({busy}) {
  // While downloading, leave the same artwork static to reserve CPU time.
  // An older core without motion also renders the static background.
  const animateWaves = supportsMotion && !busy;
  return (
    <View pointerEvents="none" className="absolute inset-0 overflow-hidden">
      <MotionView key={animateWaves ? 'top-motion' : 'top-static'} pointerEvents="none"
        {...(animateWaves ? topWaveMotion : {})}
        className="absolute top-0 right-0 w-[1280px] h-[240px]">
        <Image source={waveTop} resizeMode="stretch" className="w-[1280px] h-[240px]" />
      </MotionView>
      <MotionView key={animateWaves ? 'bottom-motion' : 'bottom-static'} pointerEvents="none"
        {...(animateWaves ? bottomWaveMotion : {})}
        className="absolute bottom-0 right-0 w-[1280px] h-[200px]">
        <Image source={waveBottom} resizeMode="stretch" className="w-[1280px] h-[200px]" />
      </MotionView>
    </View>
  );
}

const short = (value, n) => {
  const s = String(value || '');
  return s.length > n ? s.slice(0, n - 3) + '...' : s;
};

function Btn({label, onPress, selected, disabled, focusKey, onFocus, onBlur, nextFocusDown}) {
  return (
    <MotionView {...focusMotion} focusKey={focusKey} onFocus={onFocus} onBlur={onBlur} nextFocusDown={nextFocusDown} onPress={disabled ? undefined : onPress} selected={selected} disabled={disabled}
      className="rounded-lg border-2 border-[#32263F] bg-[#20162B85] px-4 py-[9px] selected:bg-[#3B2058] selected:border-[#9D64F1] disabled:bg-[#100D17] focused:bg-[#30203F] focused:border-[#E2B6FF]">
      <Text className="font-inter text-base text-white">{label}</Text>
    </MotionView>
  );
}

function useRuntime() {
  const ref = useRef(null);
  if (!ref.current) {
    try { ref.current = {rt: withHomebrewRuntime(createRuntime(),{Http:Core.Http,FileSystem:Core.FileSystem}), error: null}; }
    catch (e) { ref.current = {rt: null, error: String(e && e.message ? e.message : e)}; }
  }
  return ref.current;
}

// Keep the navigation focus targets ordinary native Views. Only the selected
// label expands; the panel does not obscure the grid or steal its focus.
function NavPill({label, icon, monogram, selected, disabled, onPress}) {
  return (
    <MotionView {...navigationMotion} onPress={disabled ? undefined : onPress}
      selected={selected} disabled={disabled}
      className={selected
        ? 'h-[46px] rounded-full border-2 border-[#D7B5FF70] bg-[#68479378] px-3 flex-row items-center gap-2 focused:border-[#F0D8FF] focused:bg-[#835BB7A8]'
        : 'w-[46px] h-[46px] rounded-full border-2 border-[#D7B5FF35] bg-[#221A3069] items-center justify-center focused:border-[#F0D8FF] focused:bg-[#64468B80]'}>
      {selected ? (
        <MotionView {...navLabelMotion} pointerEvents="none">
          <Text className="font-inter text-base text-white">{label}</Text>
        </MotionView>
      ) : icon ? <Image source={icon} resizeMode="contain" className="w-6 h-6" /> : (
        <View className="w-6 h-6 items-center justify-center">
          <Text className="font-inter text-lg text-[#EEDBFF]">{monogram}</Text>
        </View>
      )}
    </MotionView>
  );
}

// The rail keeps the same layout and focus targets at all times. A clipped
// 144px extension slides from behind it, above the main content, on focus.
// All decorative text is non-focusable; the animation cannot move the D-pad targets.
const sidebarTransition = {type:'tween',duration:0.24,ease:'easeOut'};
function Sidebar({tab,setTab,busy,locked=false}) {
  const [focusedIndex,setFocusedIndex] = useState(-1);
  useEffect(()=>{if(locked)setFocusedIndex(-1);},[locked]);
  const expanded = !locked && focusedIndex >= 0;
  const extensionMotion = supportsMotion ? {
    initial:false, animate:{x:expanded ? 0 : -144}, transition:sidebarTransition
  } : {};
  const labels = (
    <MotionView pointerEvents="none" {...extensionMotion}
      className="absolute inset-0 bg-[#181122FA] py-5 pr-3">
      <View pointerEvents="none" className="absolute right-0 top-0 bottom-0 w-px bg-[#D7B5FF65]" />
      <View className="h-[50px] justify-center gap-1 pl-2">
        <Text className="font-inter text-xl text-white">NEXUS</Text>
        <Text className="font-inter text-xs text-[#C993FF]">NEON GLASS</Text>
      </View>
      <View className="h-[24px]" />
      <View className="gap-2">
        {TABS.map((name,i) => (
          <View key={name}
            className={focusedIndex === i
              ? 'h-[56px] justify-center rounded-lg border border-[#E9CCFF] bg-[#624189A0] pl-2'
              : tab === i
                ? 'h-[56px] justify-center rounded-lg border border-[#D7B5FF60] bg-[#47306490] pl-2'
                : 'h-[56px] justify-center rounded-lg border border-transparent pl-2'}>
            <Text className={focusedIndex === i || tab === i
              ? 'font-inter text-base text-white' : 'font-inter text-base text-[#C6B7D6]'}>{name}</Text>
          </View>
        ))}
      </View>
      <View className="flex-1" />
      <View className="h-[22px] justify-center pl-2">
        <Text className="font-inter text-sm text-[#D7D1E0]">{busy ? 'Downloading' : 'Ready'}</Text>
      </View>
      <View className="h-[20px] justify-center pl-2">
        <Text className="font-inter text-xs text-[#A49CB1]">NEXUS / UI 2.8.11</Text>
      </View>
    </MotionView>
  );
  return (
    <>
      {/* Render this overlay after the page, so it slides over the page, not under it. */}
      <View pointerEvents="none" className="absolute left-[80px] top-0 bottom-0 w-[144px] overflow-hidden">
        {supportsMotion || expanded ? labels : null}
      </View>
      <View className="absolute left-0 top-0 bottom-0 w-[80px] items-center bg-[#181122FA] py-5">
        <View className="w-[50px] h-[50px] rounded-xl border-2 border-[#DFBFFF] bg-[#7542AB68] items-center justify-center">
          <Text className="font-inter text-2xl text-[#F0D8FF]">N</Text>
        </View>
        <View className="h-[24px]" />
        <View className="gap-2">
          {TABS.map((name,i) => (
            <MotionView key={name} focusKey={'nexus-nav-'+i}
              onFocus={() => {if(!locked)setFocusedIndex(i);}}
              onBlur={() => setFocusedIndex(current => current === i ? -1 : current)}
              focusable={!locked} disabled={locked} onPress={locked ? undefined : () => setTab(i)} selected={tab === i}
              className="w-[56px] h-[56px] rounded-xl border-2 border-transparent bg-[#21182D80] items-center justify-center selected:bg-[#47306490] selected:border-[#B875FF] focused:bg-[#624189A0] focused:border-[#F0D8FF]">
              <Image source={NAV_ICONS[i]} resizeMode="contain" className="w-7 h-7" />
              {tab === i ? <View pointerEvents="none" className="absolute left-0 w-1 h-6 rounded-full bg-[#D69FFF]" /> : null}
            </MotionView>
          ))}
        </View>
        <View className="flex-1" />
        <View className="h-[22px] items-center justify-center">
          <View className={busy ? 'w-2 h-2 rounded-full bg-amber-400' : 'w-2 h-2 rounded-full bg-[#D69FFF]'} />
        </View>
        <View className="h-[20px] justify-center">
          <Text className="font-inter text-xs text-[#A49CB1]">2.8.11</Text>
        </View>
      </View>
    </>
  );
}

function GameCard({item, open}) {
  const platform = String(item.platform || item.category || 'GAME').toUpperCase();
  return (
    <MotionView {...cardMotion} focusKey={'nexus-game-'+item.key} onPress={() => open(item.key)}
      className="w-[216px] h-[244px] rounded-xl border-2 border-[#D7B5FF45] bg-[#23192F73] p-1 gap-1 focused:border-[#F1DFFF] focused:bg-[#483061AD]">
      <View className="h-px bg-[#F0DBFF55] rounded-full" />
      {item.cover ? (
        <Image source={{uri: item.cover}} resizeMode="contain"
          className="w-[204px] h-[150px] rounded-lg bg-[#100B1A44]" />
      ) : (
        <View className="w-[204px] h-[150px] rounded-lg bg-[#30224261] justify-center items-center gap-3">
          <View className="w-12 h-12 rounded-xl border-2 border-[#8050C3] bg-[#2C1C41] items-center justify-center">
            <Text className="font-inter text-2xl text-[#D7B5FF]">N</Text>
          </View>
          <View className="w-8 h-[2px] rounded-full bg-[#8050C3]" />
          <Text className="font-inter text-xs text-[#A49CB1]">NO COVER</Text>
        </View>
      )}
      <View className="flex-1 justify-between px-2 py-1">
        <Text className="font-inter text-sm text-white">{short(item.title, 38)}</Text>
        <View className="flex-row justify-between items-center">
          <View className="rounded-md border border-[#D7B5FF33] bg-[#4B316F65] px-2 py-1">
            <Text className="font-inter text-xs text-[#D7B5FF]">{short(platform, 9)}</Text>
          </View>
          <Text className="font-inter text-xs text-[#A49CB1]">{item.size ? fmtBytes(item.size) : 'Library'}</Text>
        </View>
      </View>
    </MotionView>
  );
}

// Keep only the current and incoming photos mounted. The old photo stays
// visible until the incoming image loads, then the native engine crossfades.
const SLIDE_INTERVAL = 3000;
const SLIDE_TRANSITION = {type:'tween',duration:0.26,ease:'easeInOut'};
function GalleryArrow({label,icon,onPress,onFocus,onBlur}) {
  return (
    <MotionView {...focusMotion} onPress={onPress} onFocus={onFocus} onBlur={onBlur}
      className="w-[44px] h-[44px] items-center justify-center rounded-full border-2 border-[#D7B5FF65] bg-[#171121DB] focused:bg-[#684793] focused:border-[#F0D8FF]">
      <Image source={icon} resizeMode="contain" className="w-6 h-6" />
    </MotionView>
  );
}

// Keep up to seven remaining photos in one filmstrip. The focus targets
// belong to positions, not image URLs, so rotating the strip never drops focus.
function GalleryThumbnail({url,photoIndex,compact,onPress,onFocus,onBlur}) {
  return (
    <MotionView {...focusMotion} onPress={onPress} onFocus={onFocus} onBlur={onBlur}
      className={compact
        ? 'flex-1 h-[60px] overflow-hidden rounded-lg border-2 border-[#D7B5FF45] bg-[#100B1A] focused:border-[#F0D8FF] focused:bg-[#684793]'
        : 'w-[100px] h-[60px] overflow-hidden rounded-lg border-2 border-[#D7B5FF45] bg-[#100B1A] focused:border-[#F0D8FF] focused:bg-[#684793]'}>
      <Image source={{uri:url}} resizeMode="cover" className="w-full h-full" />
    </MotionView>
  );
}

function remainingPhotos(images,activeIndex) {
  if (images.length < 2) return [];
  return Array.from({length:images.length-1},(_,slot)=>{
    const photoIndex=(activeIndex+slot+1)%images.length;
    return {photoIndex,url:images[photoIndex]};
  });
}

function GameGallery({images,busy,sourceName}) {
  const [index,setIndex] = useState(0);
  const [activity,setActivity] = useState(0);
  const [displayed,setDisplayed] = useState(null);
  const [readyUri,setReadyUri] = useState(null);
  const [failedUri,setFailedUri] = useState(null);
  const count = images.length;
  const photoIndex = count ? Math.min(index,count-1) : 0;
  const requested = images[photoIndex] || null;
  const current = displayed && images.includes(displayed) ? displayed : null;
  const requestedRef = useRef(requested);
  requestedRef.current = requested;
  const pending = !!(supportsMotion && current && requested && requested !== current);
  const ready = readyUri === requested && !!requested;
  const failed = failedUri === requested && !!requested;
  // Until the incoming frame is ready, keep thumbnails and counter aligned
  // with the old picture that is actually visible.
  const activeIndex = pending && !ready && !failed ? images.indexOf(current) : photoIndex;
  const thumbnails = remainingPhotos(images,Math.max(0,activeIndex));

  useEffect(() => {
    if (!requested || !current || !supportsMotion) {
      if (displayed !== requested) setDisplayed(requested);
      return undefined;
    }
    if (!pending) return undefined;
    // Give the native onLoad event time to arrive. Older hosts that don't
    // report image callbacks still get a bounded, non-stuck fallback.
    const ms = ready ? 280 : failed ? 0 : 5000;
    const id = setTimeout(() => setDisplayed(requested),ms);
    return () => clearTimeout(id);
  }, [requested,current,pending,ready,failed,displayed]);

  const interact = useCallback(() => setActivity(n => n+1),[]);
  const move = useCallback(dir => {
    if (count < 2) return;
    interact();
    setIndex(value => (Math.min(value,count-1)+dir+count)%count);
  }, [count,interact]);
  const choosePhoto = useCallback(next => {
    if (next < 0 || next >= count) return;
    interact();
    setIndex(next);
  },[count,interact]);

  useEffect(() => {
    // Restart the 3s idle interval after every manual action or photo
    // transition. No timers when there is a single image or the page closes.
    if (count < 2 || busy || !requested || requested !== displayed) return undefined;
    const id = setTimeout(() => setIndex(value => (Math.min(value,count-1)+1)%count),SLIDE_INTERVAL);
    return () => clearTimeout(id);
  }, [count,requested,displayed,activity,busy]);

  // On supported framework versions warm just the next slide in the cache.
  useEffect(() => {
    if (busy || count < 2 || !requested || requested !== displayed ||
        !Image || typeof Image.prefetch !== 'function') return;
    const next = images[(photoIndex+1)%count];
    if (!next || next === requested) return;
    try {
      const job = Image.prefetch(next,{width:432,height:258,resizeMode:'contain'});
      if (job && typeof job.catch === 'function') job.catch(()=>{});
    } catch (e) { /* regular Image loading is the fallback */ }
  }, [count,requested,displayed,busy]);

  const layers = pending ? [current,requested] : requested ? [requested] : [];
  return (
    <MotionView {...detailMotion} className="w-[460px] rounded-xl border border-[#D7B5FF45] bg-[#23192F73] p-3 gap-3">
      <View className="flex-row justify-between items-center">
        <Text className="font-inter text-sm text-[#EAD5FF]">GALLERY</Text>
        <Text className="font-inter text-xs text-[#C5AADD]">{count ? (activeIndex+1)+' / '+count : 'No photos'}</Text>
      </View>
      <View className="relative w-[432px] h-[258px] rounded-lg overflow-hidden bg-[#100B1A55]">
        {requested ? layers.map(url => (
          <MotionView key={url} pointerEvents="none"
            {...(supportsMotion ? {initial:false,animate:{opacity:url === current || !pending || ready || failed ? 1 : 0},
              transition:SLIDE_TRANSITION} : {})}
            className="absolute inset-0 bg-[#100B1A]">
            {failedUri === url ? (
              <View className="flex-1 justify-center items-center gap-2">
                <Text className="font-inter text-lg text-[#A49CB1]">Image unavailable</Text>
              </View>
            ) : (
              <Image source={{uri:url}} resizeMode="contain"
                onLoad={() => {
                  if (requestedRef.current === url) {setReadyUri(url);setFailedUri(null);}
                }}
                onError={() => {
                  if (requestedRef.current === url) {setFailedUri(url);setReadyUri(null);}
                }}
                className="w-[432px] h-[258px]" />
            )}
          </MotionView>
        )) : (
          <View className="flex-1 justify-center items-center gap-3">
            <Text className="font-inter text-3xl text-[#B875FF]">NEXUS</Text>
            <Text className="font-inter text-sm text-[#A49CB1]">NO IMAGE AVAILABLE</Text>
          </View>
        )}
        {count > 1 ? (
          <>
            <View className="absolute left-2 top-[107px]">
              <GalleryArrow label="Previous" icon={arrowPrevious} onPress={()=>move(-1)} onFocus={interact} onBlur={interact} />
            </View>
            <View className="absolute right-2 top-[107px]">
              <GalleryArrow label="Next" icon={arrowNext} onPress={()=>move(1)} onFocus={interact} onBlur={interact} />
            </View>
          </>
        ) : null}
      </View>
      {thumbnails.length ? (
        <View className="w-[432px] flex-row gap-2 items-center">
          {thumbnails.map((thumb,slot) => (
            <GalleryThumbnail key={'thumbnail-slot-'+slot} url={thumb.url} photoIndex={thumb.photoIndex}
              compact={thumbnails.length>4}
              onPress={()=>choosePhoto(thumb.photoIndex)} onFocus={interact} onBlur={interact} />
          ))}
        </View>
      ) : null}
      <View className="flex-row justify-between items-center">
        <Text className="font-inter text-xs text-[#A49CB1]">{sourceName}</Text>
        <Text className="font-inter text-xs text-[#C5AADD]">{count > 1
          ? pending && !ready && !failed ? 'Loading photo...' : busy ? 'Auto paused' : 'Auto / 3 sec'
          : count === 1 ? 'Cover' : 'Gallery empty'}</Text>
      </View>
    </MotionView>
  );
}

// A long Text by itself cannot be scrolled with ordinary spatial focus.
// Split long paragraphs at word boundaries into focusable reading blocks.
function descriptionChunks(description) {
  const blocks=[];
  for (const paragraph of String(description || '').split(/\n\s*\n/)) {
    let rest=paragraph.trim();
    while (rest.length>360) {
      let cut=rest.lastIndexOf(' ',360);
      if (cut<120) cut=360;
      // Do not divide a Unicode surrogate pair.
      if (/[\uD800-\uDBFF]/.test(rest[cut-1])) cut--;
      blocks.push(rest.slice(0,cut).trim());
      rest=rest.slice(cut).trim();
    }
    if (rest) blocks.push(rest);
  }
  return blocks;
}

const DOWNLOAD_TOAST_MS = 5000;
const DOWNLOAD_TOAST_ACTION = 'nexus-download-toast-action';
const DOWNLOAD_SUBMIT = 'nexus-download-submit';
const DOWNLOAD_OPTIONS = 'nexus-download-options';
const downloadToastMotion = supportsMotion ? {
  initial:{y:12,opacity:0}, animate:{y:0,opacity:1},
  transition:{type:'tween',duration:0.18,ease:'easeOut'},
} : {};

// Stay inside GameDetails' trapped focus scope. No modal or automatic tab switch.
function DownloadQueuedToast({title,onOpen,onFocus,onBlur}) {
  return (
    <MotionView {...downloadToastMotion}
      className="rounded-xl border border-[#C993FF99] bg-[#2D2043F5] p-3 flex-row items-center gap-3">
      <View className="w-1 h-[46px] rounded-full bg-[#B875FF]" />
      <View className="flex-1 gap-1">
        <Text className="font-inter text-base text-green-300">Download queued</Text>
        <Text className="font-inter text-xs text-[#E4DDEB]">{short(title,58)}</Text>
      </View>
      <Btn label="Go to downloads" focusKey={DOWNLOAD_TOAST_ACTION} onPress={onOpen}
        onFocus={onFocus} onBlur={onBlur} />
    </MotionView>
  );
}

function GameDetails({entry:catalogEntry, source, busy, close, add, rt, notify, refresh, goDownloads, packages=[]}) {
  const homebrew = catalogEntry.sourceId === HOMEBREW_SOURCE_ID;
  const available = homebrew || canFetchGameDetails(source,catalogEntry);
  const [detail, setDetail] = useState(null);
  const entry = detail && detail.entry ? detail.entry : catalogEntry;
  const [status, setStatus] = useState('idle');
  const [retry, setRetry] = useState(0);
  const [panel,setPanel] = useState('about');
  const [downloadToast,setDownloadToast] = useState(null);
  const toastFocused = useRef(false);
  const {focus}=useCatalogFocus();
  const focusRef=useRef(focus);
  focusRef.current=focus;
  const dismissDownloadToast=useCallback(()=>{
    toastFocused.current=false;
    setDownloadToast(null);
  },[]);
  const showDownloadToast=useCallback(title=>{
    notify('');
    // An object gives every successful enqueue its own full five seconds.
    setDownloadToast({title});
  },[notify]);
  useEffect(()=>{
    if (!downloadToast) return undefined;
    const id=setTimeout(()=>{
      // Never move focus if the user has already moved away from the toast.
      if (toastFocused.current && typeof focusRef.current==='function') {
        if (!focusRef.current(DOWNLOAD_SUBMIT)) focusRef.current(DOWNLOAD_OPTIONS);
      }
      dismissDownloadToast();
    },DOWNLOAD_TOAST_MS);
    return ()=>clearTimeout(id);
  },[downloadToast,dismissDownloadToast]);
  const sourceUrl = source && source.url;
  const sourceId = source && source.id;
  const sourceFormat = source && source.format;
  const sourceEnabled = source && source.enabled;
  const entryKey = entry.key;
  const entryCover = entry.cover;

  useEffect(() => {
    if (!available || busy || detail && !detail.partial) return undefined;
    let active = true;
    setStatus('loading');
    (homebrew ? rt.catalog.loadHomebrewDetail(catalogEntry) : fetchGameDetails(Core.Http,source,catalogEntry)).then(value => {
      if (!active) return;
      setDetail(value);
      setStatus(value && value.partial ? 'partial' : 'ready');
    }).catch(() => {
      if (active) setStatus('offline');
    });
    return () => {active = false;};
    // Depend on stable source/entry identity, not objects recreated by catalog.sources().
  }, [available,busy,sourceId,sourceUrl,sourceFormat,sourceEnabled,entryKey,entryCover,retry]);

  const canDownload = !!entry.downloadUrl && !entry.metadataOnly;
  const hasPackages = packages.length > 0;
  const extraOptions = useMemo(()=>dreamwebSourceOptions(catalogEntry,source),[catalogEntry,source]);
  const hasOffer = hasPackages || canDownload || extraOptions.some(o=>o.entry);
  const images = detail && detail.images.length ? detail.images : entry.cover ? [entry.cover] : [];
  const savedDescription = entry.metadataOnly && !homebrew ? '' : entry.description;
  const description = (detail && detail.description) || savedDescription ||
    (available && status === 'loading' ? 'Loading game information...' : 'No description available from the source.');
  const paragraphs = useMemo(()=>descriptionChunks(description),[description]);
  const loadingMessage = !available ? 'Saved catalog entry'
    : busy && !detail ? 'Information waits until downloads finish'
    : status === 'loading' ? 'Loading information and photos...'
    : status === 'offline' ? 'Source unavailable. Showing saved catalog data.'
    : status === 'partial' ? 'Information loaded. Gallery unavailable.'
    : status === 'ready' ? 'Information from catalog source' : 'Opening game...';
  return (
    <FocusScope autoFocus trap onBack={() => {close(); return true;}}>
      <View className="flex-1 gap-3">
        <View className="flex-row items-center gap-3">
          <Btn label="Back to library" onPress={close} />
          <Text className="font-inter text-sm text-[#D7B5FF]">{homebrew ? 'HOMEBREW DETAILS' : 'GAME DETAILS'}</Text>
          <View className="flex-1" />
          <Text className="font-inter text-xs text-[#A49CB1]">{loadingMessage}</Text>
        </View>
        <View className="flex-row gap-4 flex-1">
          <GameGallery images={images} busy={busy} sourceName={entry.sourceName} />
          <MotionView {...detailMotion} className="flex-1 rounded-xl border border-[#D7B5FF45] bg-[#23192F73] p-4 gap-3">
            <View className="h-px bg-[#F0DBFF55] rounded-full" />
            <Text className="font-inter text-2xl text-white">{entry.title}</Text>
            <View className="flex-row flex-wrap gap-2">
              <View className="rounded-lg border border-[#D7B5FF35] bg-[#4B316F65] px-3 py-2">
                <Text className="font-inter text-sm text-[#EAD5FF]">{String(entry.platform || entry.category || 'Game').toUpperCase()}</Text>
              </View>
              {entry.version ? <View className="rounded-lg bg-[#32234275] px-3 py-2"><Text className="font-inter text-sm text-[#D7D1E0]">{short(entry.version,32)}</Text></View> : null}
              {entry.size ? <View className="rounded-lg bg-[#32234275] px-3 py-2"><Text className="font-inter text-sm text-[#D7D1E0]">{fmtBytes(entry.size)}</Text></View> : null}
            </View>
            <View className="flex-row gap-2 items-center">
              <Btn label="About" selected={panel==='about'} onPress={()=>setPanel('about')} />
              <Btn focusKey={DOWNLOAD_OPTIONS} label="Download options" selected={panel==='download'} onPress={()=>setPanel('download')} />
              <View className="flex-1" />
              {panel==='about' && paragraphs.length>1 ? <Text className="font-inter text-xs text-[#A49CB1]">D-pad to read more</Text> : null}
            </View>
            {panel==='download' ? (
              <DownloadOptions rt={rt} notify={notify} refresh={refresh} packages={packages}
                entry={entry} canDownload={canDownload} add={add} extraOptions={extraOptions}
                onQueued={showDownloadToast} onQueueStart={dismissDownloadToast} toastVisible={!!downloadToast}
                display={displayMetadata({key:catalogEntry.key,cover:entry.cover||catalogEntry.cover||images[0]})} />
            ) : (
            <ScrollView className="flex-1">
              <View className="gap-2">
                {paragraphs.map((paragraph,i) => (
                  <View key={'paragraph-'+i} focusable
                    className="rounded-md border border-transparent px-2 py-1 focused:border-[#D7B5FF80] focused:bg-[#4B316F45]">
                    <Text className="font-inter text-base text-[#E4DDEB]">{paragraph}</Text>
                  </View>
                ))}
                {entry.author ? <Text className="font-inter text-sm text-[#A49CB1]">{'Author: '+entry.author}</Text> : null}
                {entry.license ? <Text className="font-inter text-sm text-[#A49CB1]">{'License: '+entry.license}</Text> : null}
                {homebrew ? <Text className="font-inter text-xs text-[#A49CB1]">Developer release. Download only; no automatic installation. Check the developer's firmware requirements.</Text> : null}
              </View>
            </ScrollView>
            )}
            {panel==='about' || (available && (status === 'offline' || status === 'partial') && !busy) ? (
              <View className="flex-row flex-wrap gap-3 items-center">
                {available && (status === 'offline' || status === 'partial') && !busy ?
                  <Btn label="Retry information" onPress={() => setRetry(n => n+1)} /> : null}
                {panel==='about' && hasOffer ? <Btn label="Download" selected onPress={()=>setPanel('download')} /> : null}
                {panel==='about' && !hasOffer ? <Text className="font-inter text-sm text-[#A49CB1]">No verified file source</Text> : null}
              </View>
            ) : null}
            {downloadToast && goDownloads ? (
              <DownloadQueuedToast title={downloadToast.title}
                onOpen={()=>{dismissDownloadToast();goDownloads();}}
                onFocus={()=>{toastFocused.current=true;}} onBlur={()=>{toastFocused.current=false;}} />
            ) : null}
          </MotionView>
        </View>
      </View>
    </FocusScope>
  );
}

// Search is local, independent of the network and of the source adapter.
const MAX_SEARCH_LENGTH = 64;
function normalizeSearch(value) {
  let text = String(value || '').toLowerCase();
  if (typeof text.normalize === 'function') text = text.normalize('NFD');
  return text.replace(/[\u0300-\u036f]/g, '').replace(/['’]/g, '')
    .replace(/[-_:./(),!?]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function indexGames(entries) {
  return entries.map(item => ({item, text: normalizeSearch(item.title)}));
}

function filterGames(index, category, query) {
  const tokens = normalizeSearch(query).split(' ').filter(Boolean);
  return index.filter(e => (!category || e.item.category === category) &&
    tokens.every(token => e.text.includes(token))).map(e => e.item);
}

function SearchField({value, onPress, onClear, disabled}) {
  return (
    <View className="flex-1 flex-row gap-2 items-center">
      <MotionView {...focusMotion} onPress={disabled ? undefined : onPress} disabled={disabled}
        className="flex-1 h-[44px] flex-row items-center gap-3 rounded-xl border-2 border-[#50346D] bg-[#171121] px-3 focused:border-[#E2B6FF] focused:bg-[#2C1B42]">
        <View className="w-5 h-5 relative">
          <View className="w-[13px] h-[13px] rounded-full border-2 border-[#C993FF]" />
          <View className="absolute right-0 bottom-1 w-[8px] h-[2px] rounded-full bg-[#C993FF] rotate-45" />
        </View>
        <View className="flex-1">
          <Text className={value ? 'font-inter text-base text-white' : 'font-inter text-base text-[#A49CB1]'}>
            {value ? short(value, 38) : 'Search games...'}
          </Text>
        </View>
        <Text className="font-inter text-xs text-[#C993FF]">SEARCH</Text>
      </MotionView>
      {value ? <Btn label="Clear search" onPress={onClear} disabled={disabled} /> : null}
    </View>
  );
}

const KEY_ROWS = [
  '1234567890'.split(''),
  'QWERTYUIOP'.split(''),
  'ASDFGHJKL'.split(''),
  [...'ZXCVBNM'.split(''), '-', "'", '.'],
];

function SearchKey({letter, onPress}) {
  return (
    <View onPress={onPress}
      className="w-[72px] h-[42px] rounded-lg border-2 border-[#3A2D4D] bg-[#21182F] justify-center items-center focused:border-[#E2B6FF] focused:bg-[#55327B]">
      <Text className="font-inter text-lg text-white">{letter}</Text>
    </View>
  );
}

function SearchKeyboard({value, index, category, onApply, onClose}) {
  const [draft, setDraft] = useState(value);
  const hits = useMemo(() => filterGames(index, category, draft).length, [index, category, draft]);
  const append = char => setDraft(text => (text + char).slice(0, MAX_SEARCH_LENGTH));
  return (
    <FocusScope autoFocus trap onBack={() => { onClose(); return true; }}>
      <View className="flex-1 rounded-xl border border-[#50346D] bg-[#15121D] px-5 py-4 gap-3">
        <View className="flex-row justify-between items-center">
          <Text className="font-inter text-2xl text-white">Search games</Text>
          <Text className="font-inter text-base text-[#D7B5FF]">{hits + (hits === 1 ? ' match' : ' matches')}</Text>
        </View>
        <View className="h-[48px] rounded-lg border-2 border-[#8050C3] bg-[#0B0A10] px-4 justify-center">
          <Text className="font-inter text-xl text-white">{draft ? short(draft, 62) : 'Enter a game title'}</Text>
        </View>
        <View className="gap-2">
          {KEY_ROWS.map((letters, i) => (
            <View key={String(i)} className="flex-row justify-center gap-2">
              {letters.map(letter => (
                <SearchKey key={letter} letter={letter} onPress={() => append(letter.toLowerCase())} />
              ))}
            </View>
          ))}
        </View>
        <View className="flex-row flex-wrap justify-center gap-2">
          <Btn label="Space" onPress={() => append(' ')} />
          <Btn label="Backspace" onPress={() => setDraft(text => text.slice(0, -1))} />
          <Btn label="Clear input" onPress={() => setDraft('')} />
          <Btn label="Search" selected onPress={() => onApply(draft.trim())} />
          <Btn label="Cancel" onPress={onClose} />
        </View>
        <Text className="font-inter text-sm text-[#A49CB1]">Use D-pad / arrows to choose letters. Confirm with Search.</Text>
      </View>
    </FocusScope>
  );
}

const supportsCatalogNavigation = typeof Core.useFocusActions === 'function' || typeof Core.useFocus === 'function';
const useCatalogFocus = typeof Core.useFocusActions === 'function' ? Core.useFocusActions
  : typeof Core.useFocus === 'function' ? Core.useFocus : () => ({focus:undefined});
function CatalogNavigationScope({hasGames,children}) {
  const {focus}=useCatalogFocus();
  const onAction=useCallback(action=>catalogNavigationAction(action,focus,hasGames),[focus,hasGames]);
  return <FocusScope focusKey="nexus-catalog-page" onAction={onAction}>{children}</FocusScope>;
}

function CatalogTab({rt, notify, refresh, goDownloads}) {
  const sources = rt.catalog.sources();
  const [catalogTab, setCatalogTab] = useState(() => {
    const current = SOURCES.find(name => librarySources(sources,name).some(s=>s.enabled));
    return current || SOURCES[0];
  });
  const [category, setCategory] = useState(null);
  const [sort, setSort] = useState('title');
  const [query, setQuery] = useState('');
  const [showSearchEditor, setShowSearchEditor] = useState(false);
  const keyboardPending = useRef(false);
  const [syncing, setSyncing] = useState(false);
  const syncPending = useRef(false);
  const [selectedKey, setSelectedKey] = useState(null);
  const group=librarySources(sources,catalogTab);
  const source=group[0];
  const signature=JSON.stringify(group.map(s=>[s.id,s.cachedAt,s.enabled]));
  const targets=librarySyncTargets(group,catalogTab,category);
  const targetSignature=JSON.stringify(targets.map(s=>s.id));

  // App refreshes while downloads run; avoid re-sorting thousands of games every tick.
  const entries = useMemo(() => {
    const rows = libraryRows(rt.catalog.search({sort:sort==='published'?'title':sort}),group);
    return sort==='published'?rows.sort(comparePublished):rows;
  },
    [rt, catalogTab, signature, sort, syncing]);
  const cats = useMemo(() => libraryCategories(group,catalogTab,entries,rt.catalog.categories()), [rt,entries,signature,catalogTab]);
  const searchIndex = useMemo(() => indexGames(entries), [entries]);
  const list = useMemo(() => filterGames(searchIndex, category, query), [searchIndex, category, query]);
  const categoryHasEntries = entries.some(e => !category || e.category === category);

  const selected = selectedKey ? entries.find(item => item.key === selectedKey) : null;
  const selectedPackages = useMemo(()=>packagesForEntry(selected),[selected]);
  const stamp = libraryStamp(category ? targets : group);
  const keyboard = Core.Keyboard;

  const search = useCallback(async () => {
    if (keyboardPending.current) return;
    if (!keyboard || !keyboard.available || typeof keyboard.open !== 'function') {
      setShowSearchEditor(true);
      return;
    }
    keyboardPending.current = true;
    try {
      const result = await keyboard.open({title: 'Search games', text: query, enter: 'search', maxLength: MAX_SEARCH_LENGTH});
      if (result && result.status === 'done') {
        setQuery(String(result.text || '').slice(0, MAX_SEARCH_LENGTH).trim());
      }
    } catch (e) {
      // If the host's system keyboard cannot open, the built-in keyboard still works.
      setShowSearchEditor(true);
    } finally { keyboardPending.current = false; }
  }, [keyboard, query]);
  const applySearch = useCallback(value => {
    setQuery(String(value || '').slice(0, MAX_SEARCH_LENGTH).trim());
    setShowSearchEditor(false);
  }, []);
  const closeSearch = useCallback(() => setShowSearchEditor(false), []);

  const sync = useCallback(async () => {
    if (syncPending.current) return;
    if (rt.downloads.isBusy()) { notify('Sync is blocked while a download is running'); return; }
    if (!targets.length) { notify(catalogTab + ': no enabled source for this category'); return; }
    syncPending.current = true;
    setSyncing(true);
    try {
      const res=[];
      for (const target of targets) {
        try {
          res.push(...(await rt.catalog.sync(target.id)));
        } catch(e) {res.push({ok:false,error:String(e.message||e)});}
      }
      const bad = res.filter(r => !r.ok);
      notify(!res.length ? 'No enabled source' : bad.length
        ? `Offline or failed: ${bad[0].error}. Showing saved copy.` : catalogTab + ' updated');
    } catch (e) { notify(e.message || String(e)); }
    finally { syncPending.current = false; setSyncing(false); refresh(); }
  }, [rt, notify, refresh, targetSignature, catalogTab]);

  const add = useCallback((entry,folder='') => {
    try {
      if (!entry.downloadUrl || entry.metadataOnly) { notify('No direct file available'); return; }
      if (entry.internalOnly && rt.settings.get().downloadRoot !== '/data') { notify('Developer requires internal storage'); return; }
      const existingIds=new Set(rt.downloads.list().map(item=>item.id));
      const result=enqueueDirectFile(rt,entry,folder);
      if (existingIds.has(result.id)) { notify('Already in the download queue'); return false; }
      return true;
    } catch (e) { notify(e.message || String(e)); return false; }
    finally { refresh(); }
  }, [rt, notify, refresh]);

  const open = useCallback(key => setSelectedKey(key), []);
  const close = useCallback(() => setSelectedKey(null), []);
  const renderItem = useCallback(({item}) => <GameCard item={item} open={open} />, [open]);

  if (selected) return <GameDetails key={selected.key} entry={selected} source={sources.find(s=>s.id===selected.sourceId)}
    busy={rt.downloads.isBusy() || syncing} close={close} add={add}
    rt={rt} notify={notify} refresh={refresh} goDownloads={goDownloads} packages={selectedPackages} />;
  if (showSearchEditor) return <SearchKeyboard value={query} index={searchIndex} category={category}
    onApply={applySearch} onClose={closeSearch} />;

  return (
    <CatalogNavigationScope hasGames={list.length>0}>
    <View className="flex-1 gap-3">
      <View className="flex-row gap-3 items-center">
        <View className="flex-row gap-2">
          {SOURCES.map(name => <NavPill key={name} label={name} monogram={name[0]} selected={catalogTab === name} disabled={syncing}
            onPress={() => { setCatalogTab(name); setCategory(null); setQuery(''); setSelectedKey(null); setShowSearchEditor(false); }} />)}
        </View>
        <SearchField value={query} onPress={search} onClear={() => setQuery('')} disabled={syncing} />
      </View>
      <View className="flex-row flex-wrap gap-2 items-center">
        <Btn label="Sync catalog" focusKey="nexus-sync-catalog" onPress={sync} selected={syncing} />
        <Btn focusKey={CATALOG_TOP} label={'Category: ' + (category ? short((cats.find(c => c.id === category) || {title: category}).title, 20) : 'All')} disabled={syncing}
          onPress={() => { const ids = [null, ...cats.map(c => c.id)]; setCategory(ids[(ids.indexOf(category) + 1) % ids.length]); }} />
        <Btn focusKey={CATALOG_SORT} label={'Sort: ' + SORT_LABELS[sort]} onPress={() => setSort(SORTS[(SORTS.indexOf(sort) + 1) % SORTS.length])} />
        <View className="flex-1" />
        <Text className="font-inter text-sm text-[#A49CB1]">{syncing ? 'Updating catalog...' : 'Last sync: ' + stamp}</Text>
      </View>
      <View className="flex-row justify-between items-center">
        <View className="flex-row gap-3 items-center">
          <View className="w-1 h-5 rounded-full bg-[#B875FF]" />
          <Text className="font-inter text-lg text-white">{query ? 'Search results' : category ? 'Filtered titles' : catalogTab === 'Homebrew' ? 'Homebrew library' : 'All games'}</Text>
          <View className="rounded-full bg-[#2D203E] px-3 py-1">
            <Text className="font-inter text-sm text-[#D7B5FF]">{String(list.length)}</Text>
          </View>
        </View>
        <Text className="font-inter text-sm text-[#A49CB1]">{supportsCatalogNavigation ? 'L1 Menu    R1 Games' : 'Select a game to view details'}</Text>
      </View>
      {list.length === 0 ? (
        <View className="flex-1 rounded-xl border border-[#33283F] bg-[#15121D99] justify-center items-center gap-3 p-6">
          <Text className="font-inter text-2xl text-white">{categoryHasEntries ? 'No matching games' : 'Your library is empty'}</Text>
          <Text className="font-inter text-base text-[#A49CB1]">{categoryHasEntries ? 'Try another category or search.' : source ? 'Sync the catalog to load available entries.' : 'Configure source "' + catalogTab + '" in config.js.'}</Text>
          {categoryHasEntries ? <Btn label="Reset filters" onPress={() => { setCategory(null); setQuery(''); }} /> : <Btn label="Sync catalog" focusKey="nexus-sync-empty" onPress={sync} selected={syncing} />}
        </View>
      ) : (
        <ScrollView key={catalogTab + ':' + sort + ':' + category + ':' + query} className="flex-1 pt-1">
          <FocusScope focusKey={CATALOG_GRID} restoreFocus>
            <VirtualList data={list} keyExtractor={e => e.key} renderItem={renderItem}
              numColumns={5} itemHeight={244} rowGap={12} columnGap={12} />
          </FocusScope>
        </ScrollView>
      )}
    </View>
    </CatalogNavigationScope>
  );
}
// Source selection lives inside the selected catalog detail page.
// A resource option corresponds to one authorized source for a complete offer.
// For multi-file packages the sizes are summed, not treated as alternative files.
function sourceOptions(packages,entry,canDownload) {
  if (packages.length) return packages.flatMap(pkg=>pkg.mirrors.map(m=>({
    id:pkg.id+':'+m.id, resource:m.label, edition:pkg.edition||pkg.title,
    names:pkg.parts.map(f=>f.filename), size:pkg.total, pkg, mirrorId:m.id, demo:pkg.demo
  })));
  if (!canDownload || !entry || entry.metadataOnly || !entry.downloadUrl) return [];
  const host=/^https?:\/\/([^/?#]+)/i.exec(entry.downloadUrl);
  return [{id:'direct',resource:entry.source||entry.sourceName||(host?host[1]:'Direct file'),
    edition:'Direct file',names:[entry.filename||filenameFromUrl(entry.downloadUrl)],
    size:entry.size,entry}];
}
function sourceFileLabel(option) {
  if (!option) return '';
  const count=option.names.length;
  const first=option.names.slice(0,2).map(n=>short(n,count>1?34:66)).join(' + ');
  return first+(count>2?' + '+(count-2)+' more':'');
}
function sourceSizeLabel(option) {
  return option && Number.isFinite(option.size) && option.size>0 ? fmtBytes(option.size) : 'Size unknown';
}
function DownloadOptions({rt,notify,refresh,packages,entry,canDownload,add,extraOptions=[],onQueued,onQueueStart,toastVisible,display}) {
  const [openDestination,setOpenDestination] = useState(false);
  const [openSources,setOpenSources] = useState(false);
  const [sourceId,setSourceId] = useState(null);
  const [previewSelected,setPreviewSelected] = useState(false);
  const baseOptions=useMemo(()=>extraOptions.length ? extraOptions : sourceOptions(packages,entry,canDownload),[packages,entry,canDownload,extraOptions]);
  const options=[...baseOptions,...mirrorOptions(baseOptions)];
  const chosen=options.find(o=>o.id===sourceId)||options[0]||null;
  const current=rt.settings.get().downloadRoot;
  const root=isDownloadRoot(current)?current:null;
  const targets=downloadTargets(rt);
  const previewTarget=desktopPreviewTarget(Core,chosen && chosen.entry);
  const previewActive=previewSelected && !!previewTarget;
  const ready=previewSelected ? !!(previewTarget && previewTarget.usable)
    : targets.some(d=>d.path===root && d.usable) && (!entry.internalOnly || root==='/data');
  const selectDrive=drive=>{
    try {
      chooseDownloadDrive(rt,drive);
      setPreviewSelected(false);
      setOpenDestination(false);
      notify('Destination: '+displayDownloadPath(drive.path));
    } catch(e) {notify(e.message||String(e));}
    refresh();
  };
  const queue = () => {
    if (!ready || !chosen || chosen.unavailable) return;
    onQueueStart();
    if (chosen.expiresAt != null && chosen.expiresAt*1000 <= Date.now()) {
      notify('Link expired. Refresh the mirror locally.');
      return;
    }
    if (previewActive) {
      try {
        queueDesktopPreview(rt,Core,{...chosen.entry,...display});
        onQueued(chosen.entry.title);
      } catch(e) {notify(e.message||String(e));}
      refresh();
      return;
    }
    if (chosen.entry) {if(add({...chosen.entry,...display}))onQueued(chosen.entry.title);return;}
    try {
      enqueuePackage(rt,{...chosen.pkg,...display},chosen.mirrorId);
      onQueued(chosen.pkg.title);
    } catch(e) { notify(e.message || String(e)); }
    refresh();
  };
  return (
    <ScrollView className="flex-1">
      <View className="gap-3">
        <Text className="font-inter text-xs text-[#C993FF]">DESTINATION</Text>
        {entry.internalOnly ? <Text className="font-inter text-xs text-[#A49CB1]">This release requires internal storage.</Text> : null}
        <MotionView {...focusMotion} onPress={()=>{setOpenDestination(v=>!v);setOpenSources(false);}} selected={openDestination}
          className="rounded-lg border-2 border-[#50346D] bg-[#23192F73] px-3 py-3 flex-row items-center gap-2 focused:border-[#F0D8FF]">
          <View className="flex-1">
            <Text className="font-inter text-base text-white">{previewActive ? 'Ubuntu preview' : previewSelected ? 'Choose destination' : displayDownloadPath(root)}</Text>
          </View>
        </MotionView>
        {openDestination ? (
          <View className="gap-1 rounded-lg border border-[#D7B5FF45] bg-[#23192F73] p-2">
            {targets.map(d=><Btn key={d.path} label={d.destination+(d.mounted?' - '+fmtBytes(d.free)+' free':' - Not mounted')}
              selected={!previewSelected && d.path===root} disabled={!d.usable || (entry.internalOnly && d.path!=='/data')} onPress={()=>selectDrive(d)} />)}
            {previewTarget ? <Btn label={'Ubuntu preview - '+fmtBytes(previewTarget.free)+' free'}
              selected={previewActive} disabled={!previewTarget.usable} onPress={()=>{setPreviewSelected(true);setOpenDestination(false);}} /> : null}
          </View>
        ):null}
        {previewActive ? <Text className="font-inter text-xs text-[#A49CB1]">Preview saves the file on this PC only; no console installation.</Text> : null}
        <Text className="font-inter text-xs text-[#C993FF]">DOWNLOAD SOURCE</Text>
        {chosen ? (
          <>
            <MotionView {...focusMotion} focusKey="nexus-source-dropdown" onPress={()=>{setOpenSources(v=>!v);setOpenDestination(false);}} selected={openSources}
              className="rounded-lg border-2 border-[#50346D] bg-[#23192F73] px-3 py-3 flex-row items-center gap-2 focused:border-[#F0D8FF]">
              <View className="flex-1 gap-1">
                <Text className="font-inter text-base text-white">{chosen.resource}</Text>
                <Text className="font-inter text-xs text-[#D7D1E0]">{sourceFileLabel(chosen)}</Text>
              </View>
              <Text className="font-inter text-sm text-[#EAD5FF]">{sourceSizeLabel(chosen)}</Text>
            </MotionView>
            {openSources ? (
              <View className="gap-1 rounded-lg border border-[#D7B5FF45] bg-[#23192F73] p-2">
                {options.map(o=><MotionView key={o.id} focusKey={'nexus-source-option-'+o.id}
                  {...focusMotion} selected={chosen.id===o.id}
                  onPress={()=>{setSourceId(o.id);setOpenSources(false);if(!desktopPreviewTarget(Core,o.entry))setPreviewSelected(false);}}
                  className="flex-row items-center gap-2 rounded-lg border-2 border-transparent bg-[#20162B85] p-2 selected:bg-[#3B2058] selected:border-[#9D64F1] focused:border-[#F0D8FF]">
                  <View className="flex-1 gap-1">
                    <Text className="font-inter text-base text-white">{o.resource+' - '+o.edition}</Text>
                    <Text className="font-inter text-xs text-[#D7D1E0]">{sourceFileLabel(o)}</Text>
                    {o.unavailable ? <Text className="font-inter text-xs text-amber-300">Not ready</Text> : null}
                  </View>
                  <Text className="font-inter text-sm text-[#EAD5FF]">{sourceSizeLabel(o)}</Text>
                </MotionView>)}
              </View>
            ):null}
            {chosen.note ? <Text className="font-inter text-sm text-[#D7D1E0]">{chosen.note}</Text> : null}
            <View className="flex-row gap-2 items-center">
              <Text className="font-inter text-xs text-[#A49CB1]">{chosen.unavailable ? 'Not ready' : chosen.names.length+' '+(chosen.names.length===1?'file':'files')+(chosen.demo?' - Local demo':'')}</Text>
              <View className="flex-1" />
              <Btn focusKey={DOWNLOAD_SUBMIT} nextFocusDown={toastVisible ? DOWNLOAD_TOAST_ACTION : undefined}
                label={chosen.unavailable ? "Unavailable" : "Download"} selected disabled={!ready || !!chosen.unavailable} onPress={queue} />
            </View>
          </>
        ) : (
          <View className="rounded-lg border border-[#D7B5FF45] bg-[#23192F73] p-3 gap-2">
            <Text className="font-inter text-base text-white">No sources available</Text>
            <Text className="font-inter text-sm text-[#A49CB1]">No verified file source is configured.</Text>
            <Btn label="Download unavailable" disabled={true} />
          </View>
        )}
      </View>
    </ScrollView>
  );
}

// Download history and live progress. Covers and elapsed times come from the
// existing persisted queue; they do not depend on staying on this screen.
const DOWNLOAD_STATES = {queued:'Queued',active:'Downloading',paused:'Paused',done:'Completed',failed:'Failed',canceled:'Canceled'};
const DOWNLOADS_HEADER='nexus-downloads-header';
function downloadStats(item) {
  const received = Math.max(0,Number(item.received)||0);
  const known = Number.isFinite(item.total) && item.total>0;
  const total = known ? item.total : null;
  const percent = item.state==='done' ? 100 : known ? Math.max(0,Math.min(100,received/total*100)) : null;
  return {received,total,percent,speed:item.state==='active' ? Math.max(0,Number(item.speed)||0) : 0,
    elapsed:item.elapsedSeconds,
    eta:item.state==='done' ? 0 : item.state==='active' && Number.isFinite(item.eta) ? item.eta : null};
}
function DownloadArtwork({cover}) {
  const [failed,setFailed]=useState(null);
  return (
    <View pointerEvents="none" className="w-[154px] h-[190px] overflow-hidden rounded-lg border border-[#D7B5FF35] bg-[#171121] items-center justify-center">
      {cover && cover!==failed ? <Image source={{uri:cover}} onError={()=>setFailed(cover)} resizeMode="contain" className="w-full h-full" /> : (
        <View className="items-center gap-2">
          <Image source={iconDownloads} resizeMode="contain" className="w-10 h-10" />
          <Text className="font-inter text-xs text-[#A49CB1]">NO COVER</Text>
        </View>
      )}
    </View>
  );
}
function DownloadMetric({label,value}) {
  return (
    <View className="flex-1 gap-1">
      <Text className="font-inter text-xs text-[#A49CB1]">{label}</Text>
      <Text className="font-inter text-sm text-[#E4DDEB]">{value}</Text>
    </View>
  );
}
function DownloadsTab({rt, notify, refresh, downloadHandoff, finishDownloadHandoff}) {
  const {focus}=useCatalogFocus();
  const focusRef=useRef(focus);
  focusRef.current=focus;
  useEffect(()=>{
    if(!downloadHandoff)return undefined;
    // Focus the content after it mounts, not the previously focused sidebar.
    // Retry briefly for hosts that apply layout on the following frame.
    let timer, attempts=0;
    const move=()=>{
      if(typeof focusRef.current==='function' && focusRef.current(DOWNLOADS_HEADER)) {
        finishDownloadHandoff();return;
      }
      attempts++;
      if(attempts<5)timer=setTimeout(move,60);
      else finishDownloadHandoff();
    };
    timer=setTimeout(move,0);
    return ()=>clearTimeout(timer);
  },[downloadHandoff,finishDownloadHandoff]);
  const items = rt.downloads.list();
  const catalogStamp=JSON.stringify(rt.catalog.sources().map(s=>[s.id,s.cachedAt,s.enabled]));
  const coverIndex=useMemo(()=>downloadCoverIndex(rt.catalog.entries()),[rt,catalogStamp]);
  const active = items.filter(i=>i.state==='active').length;
  const queued = items.filter(i=>i.state==='queued').length;
  const paused = items.filter(i=>i.state==='paused').length;
  const done = items.filter(i=>i.state==='done').length;
  const speed = items.reduce((sum,i)=>sum+downloadStats(i).speed,0);
  const act = (fn,id) => {
    try {fn(id);} catch(e) {if(notify) notify(e.message || String(e));}
    refresh();
  };
  const renderItem = useCallback(({item}) => {
    const primary = item.state === 'active' || item.state === 'queued' ? ['Pause', rt.downloads.pause]
      : item.state === 'paused' ? ['Resume', rt.downloads.resume]
      : item.state === 'failed' || item.state === 'canceled' ? ['Retry', rt.downloads.retry] : null;
    const stat=downloadStats(item);
    const pct=stat.percent===null?'--':stat.percent.toFixed(1)+'%';
    const name=String(item.destination||'').split('/').pop();
    const statusClass=item.state==='done'?'font-inter text-sm text-green-300'
      :item.state==='failed'?'font-inter text-sm text-red-300'
      :item.state==='paused'?'font-inter text-sm text-amber-300':'font-inter text-sm text-[#D7B5FF]';
    return (
      <View className="h-[216px] rounded-xl bg-[#23192F73] border border-[#D7B5FF45] p-3 flex-row gap-3">
        <DownloadArtwork cover={resolveDownloadCover(item,coverIndex)} />
        <View className="flex-1 gap-2">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-1 gap-1">
              <Text className="font-inter text-lg text-white">{short(item.title,64)}</Text>
              <Text className="font-inter text-xs text-[#A49CB1]">{short([name,item.sourceLabel,item.rangeBytes?fmtBytes(item.rangeBytes)+' blocks':null].filter(Boolean).join(' - '),92)}</Text>
            </View>
            <Text className={statusClass}>{DOWNLOAD_STATES[item.state]||item.state}</Text>
            <Text className="font-inter text-xl text-white">{pct}</Text>
          </View>
          <View className="h-[6px] rounded-full bg-[#322342] flex-row overflow-hidden">
            {stat.percent!==null && stat.percent>0 ? <View style={{flex:Math.max(.001,stat.percent)}} className="h-[6px] rounded-full bg-[#B875FF]" /> : null}
            {stat.percent===null || stat.percent<100 ? <View style={{flex:stat.percent===null?100:Math.max(.001,100-stat.percent)}} /> : null}
          </View>
          <View className="flex-row gap-2 items-center">
            <DownloadMetric label="DOWNLOADED" value={fmtBytes(stat.received)+' / '+fmtBytes(stat.total)} />
            <DownloadMetric label="SPEED" value={fmtSpeed(stat.speed)} />
            <DownloadMetric label={item.elapsedPartial?'ELAPSED (TRACKED)':'ELAPSED'} value={formatDownloadTime(stat.elapsed)} />
            <DownloadMetric label="TIME LEFT" value={formatDownloadTime(stat.eta)} />
          </View>
          {item.error ? <Text className="font-inter text-xs text-red-300">{short(item.error,100)}</Text> : null}
          <View className="flex-1" />
          <View className="flex-row gap-2 items-center">
            {primary ? <Btn label={primary[0]} onPress={() => act(primary[1], item.id)} /> : null}
            {item.state !== 'done' && item.state !== 'canceled' ? <Btn label="Cancel" onPress={() => act(rt.downloads.cancel, item.id)} /> : null}
            {item.state==='done' ? <Text className="font-inter text-sm text-[#A49CB1]">{item.sha256?'SHA-256 verified':'File saved'}</Text> : null}
            <View className="flex-1" />
            <Text className="font-inter text-xs text-[#A49CB1]">{short(item.destination,58)}</Text>
          </View>
        </View>
      </View>
    );
  }, [rt, refresh, notify,coverIndex]);
  return (
    <FocusScope autoFocus={!!downloadHandoff}>
      <View className="flex-1 gap-3">
        <View className="flex-row items-center gap-3 rounded-xl bg-[#23192F73] border border-[#D7B5FF45] px-4 py-3">
          <View focusable focusKey={DOWNLOADS_HEADER} onFocus={finishDownloadHandoff}
            className="flex-1 gap-1 rounded-lg border border-transparent focused:border-[#D7B5FF] p-1">
            <Text className="font-inter text-xs text-[#C993FF]">TOTAL DOWNLOAD SPEED</Text>
            <Text className="font-inter text-2xl text-white">{fmtSpeed(speed)}</Text>
          </View>
          <View className="flex-1 gap-1">
            <Text className="font-inter text-xs text-[#C993FF]">QUEUE</Text>
            <Text className="font-inter text-base text-white">{active+' active - '+queued+' queued'}</Text>
            <Text className="font-inter text-xs text-[#D7D1E0]">{paused+' paused - '+done+' completed'}</Text>
          </View>
          <Btn label="Clear finished" onPress={() => { rt.downloads.clearFinished(); refresh(); }} />
        </View>
        {items.length === 0 ? <View className="flex-1 justify-center items-center gap-3">
          <Text className="font-inter text-xl text-white">Downloads are empty</Text>
          <Text className="font-inter text-sm text-[#A49CB1]">Choose a file source on a catalog detail page.</Text>
        </View> : (
          <ScrollView className="flex-1">
            <VirtualList data={items} keyExtractor={i => i.id} renderItem={renderItem} numColumns={1} itemHeight={216} rowGap={12} columnGap={12} />
          </ScrollView>
        )}
      </View>
    </FocusScope>
  );
}

function StorageTab({rt, notify, refresh}) {
  const drives = downloadTargets(rt);
  const current=rt.settings.get().downloadRoot;
  const root=isDownloadRoot(current)?current:null;
  const pick = d => {
    try {chooseDownloadDrive(rt,d);notify('Destination: '+d.destination);}
    catch(e) {notify(e.message||String(e));}
    refresh();
  };
  return (
    <ScrollView className="flex-1">
      <Text className="font-inter text-lg text-[#D7D1E0]">{'Selected: '+displayDownloadPath(root)}</Text>
      <View className="gap-3 py-3">
        {drives.map(d => (
          <Btn key={d.path} selected={d.path === root} disabled={!d.usable} onPress={() => pick(d)}
            label={d.destination+(d.mounted?' - '+fmtBytes(d.free)+' free':' - Not mounted')} />
        ))}
      </View>
    </ScrollView>
  );
}

function SettingsTab({rt, notify, refresh}) {
  const s = rt.settings.get();
  const cycle = (key, values) => {
    const next = values[(values.indexOf(s[key]) + 1) % values.length];
    try { rt.settings.set(key, next); if (key === 'rateLimitMBs') rt.applyRateLimit(); } catch (e) { notify(e.message); }
    refresh();
  };
  const sources = rt.catalog.sources();
  return (
    <ScrollView className="flex-1">
      <View className="flex-row flex-wrap gap-3 py-3">
        <Btn label={`Connections: ${s.connections}`} onPress={() => cycle('connections', CONNECTIONS)} />
        <Btn label={`Adaptive: ${s.adaptive ? 'on' : 'off'}`} onPress={() => cycle('adaptive', [true, false])} />
        <Btn label={`Speed limit: ${s.rateLimitMBs ? s.rateLimitMBs + ' MB/s' : 'none'}`} onPress={() => cycle('rateLimitMBs', RATES)} />
      </View>
      <Text className="font-inter text-base text-[#A49CB1]">Removing a speed limit takes effect after restarting the app. Connection changes apply to the next download.</Text>
      <Text className="font-inter text-xl text-white">Catalog sources</Text>
      <Text className="font-inter text-base text-[#A49CB1]">Sources are set in config.js at build time.</Text>
      <View className="flex-row flex-wrap gap-3 py-3">
        {sources.length === 0 ? <Text className="font-inter text-lg text-[#A49CB1]">None configured</Text> : null}
        {sources.map(src => (
          <Btn key={src.id} selected={src.enabled} onPress={() => { rt.catalog.setEnabled(src.id, !src.enabled); refresh(); }}
            label={`${src.enabled ? 'On' : 'Off'}: ${src.name}${src.status && !src.status.ok ? ' (' + src.status.error + ')' : ''}`} />
        ))}
      </View>
    </ScrollView>
  );
}

function App() {
  const {rt, error} = useRuntime();
  const [tab, setTab] = useState(0);
  const [downloadHandoff,setDownloadHandoff]=useState(false);
  const goDownloads=useCallback(()=>{
    setDownloadHandoff(true);
    setTab(1);
  },[]);
  const finishDownloadHandoff=useCallback(()=>setDownloadHandoff(false),[]);
  const [, setTick] = useState(0);
  const [msg, setMsg] = useState('');
  const refresh = useCallback(() => setTick(t => t + 1), []);
  const notify = useCallback(m => setMsg(m), []);

  useEffect(() => {
    if (!rt) return undefined;
    const id = setInterval(refresh, 500);
    return () => clearInterval(id);
  }, [rt, refresh]);

  const busy = rt ? rt.downloads.isBusy() : false;
  useEffect(() => {
    if (!busy) return undefined;
    try { Power.keepAwake(true); } catch (e) { /* ignore */ }
    return () => { try { Power.keepAwake(false); } catch (e) { /* ignore */ } };
  }, [busy]);

  if (error) return <View className="flex-1 bg-[#0B0A10] p-10"><Text className="font-inter text-2xl text-red-300">{'Startup error: ' + error}</Text></View>;

  const props = {rt, notify, refresh, goDownloads};
  return (
    <FocusScope>
      <View className="flex-1 relative overflow-hidden bg-[#0B0A10]">
        <NeonWaves busy={busy} />
        <View className="flex-1 pl-[104px] pr-6 py-4 gap-3">
          <View className="flex-row justify-between items-center">
            <MotionView key={tab} {...headingMotion} className="gap-1">
              <Text className="font-inter text-xs text-[#C993FF]">NEXUS / {TABS[tab].toUpperCase()}</Text>
              <Text className="font-inter text-3xl text-white">{tab === 0 ? 'Game library' : TABS[tab]}</Text>
              <Text className="font-inter text-sm text-[#A49CB1]">{DESCRIPTIONS[tab]}</Text>
            </MotionView>
            <View className="w-[120px] h-1 rounded-full bg-[#2D203E] flex-row">
              <View className="w-[64px] rounded-full bg-[#B875FF]" />
              <View className="w-[24px] rounded-full bg-[#E4A5FF]" />
            </View>
          </View>
          <View className="flex-1">
            {tab === 0 ? <CatalogTab {...props} /> : null}
            {tab === 1 ? <DownloadsTab {...props} downloadHandoff={downloadHandoff} finishDownloadHandoff={finishDownloadHandoff} /> : null}
            {tab === 2 ? <StorageTab {...props} /> : null}
            {tab === 3 ? <SettingsTab {...props} /> : null}
          </View>
          <View className="gap-2">
            <View className="h-px bg-[#211B2C]" />
            <View className="flex-row justify-between gap-3 items-center">
              <Text className="font-inter text-sm text-[#A49CB1]">D-pad  Navigate    Cross  Select</Text>
              <View className="flex-1">
                <Text className="font-inter text-sm text-amber-300">{short(msg, 100)}</Text>
              </View>
            </View>
          </View>
        </View>
        <Sidebar tab={tab} setTab={setTab} busy={busy} locked={downloadHandoff} />
      </View>
    </FocusScope>
  );
}

AppRegistry.registerComponent('nexus', () => App);
