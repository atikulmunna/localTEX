//! Spell checking through the system's own checker: on Windows the dictionaries WebView2
//! uses, on a Mac the ones every app shares, including words added to the user's dictionary
//! elsewhere. Unlike the browser's built-in checker, it reads the whole text, not only words as they are typed. Offsets are UTF-16 code units,
//! which is how JavaScript strings count.
use localtex_core::workspace::Result;
use serde::Serialize;

#[derive(Serialize)]
pub struct Misspelling {
    pub from: u32,
    pub to: u32,
}

#[cfg(windows)]
mod windows_checker {
    use super::{Misspelling, Result};
    use windows::{
        core::{HSTRING, PWSTR},
        Win32::{
            Globalization::{
                ISpellChecker, ISpellCheckerFactory, SpellCheckerFactory, CORRECTIVE_ACTION_DELETE,
            },
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, IEnumString, CLSCTX_INPROC_SERVER,
                COINIT_MULTITHREADED,
            },
        },
    };

    fn factory() -> Result<ISpellCheckerFactory> {
        unsafe {
            // Blocking worker threads join the multithreaded apartment; repeating it is harmless.
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            CoCreateInstance(&SpellCheckerFactory, None, CLSCTX_INPROC_SERVER)
                .map_err(|e| format!("Windows spell checking is unavailable: {e}"))
        }
    }
    fn strings(list: IEnumString) -> Vec<String> {
        let mut found = Vec::new();
        loop {
            let mut item = [PWSTR::null()];
            let mut fetched = 0;
            let result = unsafe { list.Next(&mut item, Some(&mut fetched)) };
            if result.is_err() || fetched == 0 {
                break;
            }
            unsafe {
                found.push(item[0].to_string().unwrap_or_default());
                CoTaskMemFree(Some(item[0].0 as _));
            }
        }
        found
    }
    fn checker(language: &str) -> Result<ISpellChecker> {
        let factory = factory()?;
        let tag = HSTRING::from(language);
        unsafe {
            if !factory
                .IsSupported(&tag)
                .map_err(|e| e.to_string())?
                .as_bool()
            {
                return Err(format!(
                    "Windows has no spelling dictionary for {language}. Add the language in Windows Settings."
                ));
            }
            factory.CreateSpellChecker(&tag).map_err(|e| e.to_string())
        }
    }
    pub fn languages() -> Result<Vec<String>> {
        Ok(strings(
            unsafe { factory()?.SupportedLanguages() }.map_err(|e| e.to_string())?,
        ))
    }
    pub fn check(language: &str, text: &str) -> Result<Vec<Misspelling>> {
        let checker = checker(language)?;
        let errors = unsafe { checker.Check(&HSTRING::from(text)) }.map_err(|e| e.to_string())?;
        let mut found = Vec::new();
        loop {
            let mut error = None;
            // S_FALSE (1) marks the end of the list.
            if unsafe { errors.Next(&mut error) }.0 != 0 {
                break;
            }
            let Some(error) = error else { break };
            unsafe {
                // Repeated words ("the the") are reported for deletion; LaTeX source makes those
                // unreliable once commands are blanked out, so only misspellings are kept.
                if error.CorrectiveAction().map_err(|e| e.to_string())? == CORRECTIVE_ACTION_DELETE
                {
                    continue;
                }
                let from = error.StartIndex().map_err(|e| e.to_string())?;
                let length = error.Length().map_err(|e| e.to_string())?;
                found.push(Misspelling {
                    from,
                    to: from + length,
                });
            }
        }
        Ok(found)
    }
    pub fn suggest(language: &str, word: &str) -> Result<Vec<String>> {
        let list = unsafe { checker(language)?.Suggest(&HSTRING::from(word)) }
            .map_err(|e| e.to_string())?;
        Ok(strings(list).into_iter().take(8).collect())
    }
    pub fn add(language: &str, word: &str) -> Result<()> {
        unsafe { checker(language)?.Add(&HSTRING::from(word)) }.map_err(|e| e.to_string())
    }
}
#[cfg(windows)]
pub use windows_checker::{add, check, languages, suggest};

#[cfg(target_os = "macos")]
mod mac_checker {
    use super::{Misspelling, Result};
    use objc2_app_kit::NSSpellChecker;
    use objc2_foundation::{NSNotFound, NSRange, NSString};
    use std::sync::{Mutex, MutexGuard};

    /// One caller at a time: the checker is a single object shared by the whole app.
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    fn lock() -> MutexGuard<'static, ()> {
        ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// The interface uses web language tags ("en-GB"); macOS names dictionaries "en_GB".
    fn dictionary(tag: &str) -> objc2::rc::Retained<NSString> {
        NSString::from_str(&tag.replace('-', "_"))
    }
    pub fn languages() -> Result<Vec<String>> {
        let _guard = lock();
        Ok(NSSpellChecker::sharedSpellChecker()
            .availableLanguages()
            .iter()
            .map(|name| name.to_string().replace('_', "-"))
            .collect())
    }
    pub fn check(language: &str, text: &str) -> Result<Vec<Misspelling>> {
        let _guard = lock();
        let checker = NSSpellChecker::sharedSpellChecker();
        let (language, text) = (dictionary(language), NSString::from_str(text));
        // NSString counts UTF-16 code units, as JavaScript does.
        let length = text.length();
        let mut found = Vec::new();
        let mut start = 0;
        // Word by word, because only this call keeps to one dialect: checking a whole text at
        // once marks "colour" even for British English.
        while start < length {
            // SAFETY: a null word count means it isn't wanted.
            let range = unsafe {
                checker.checkSpellingOfString_startingAt_language_wrap_inSpellDocumentWithTag_wordCount(
                    &text,
                    start as isize,
                    Some(&language),
                    false,
                    0,
                    std::ptr::null_mut(),
                )
            };
            if range.location == NSNotFound as usize || range.length == 0 || range.location < start {
                break;
            }
            start = range.location + range.length;
            found.push(Misspelling {
                from: range.location as u32,
                to: start as u32,
            });
        }
        Ok(found)
    }
    pub fn suggest(language: &str, word: &str) -> Result<Vec<String>> {
        let _guard = lock();
        let word = NSString::from_str(word);
        let guesses = NSSpellChecker::sharedSpellChecker()
            .guessesForWordRange_inString_language_inSpellDocumentWithTag(
                NSRange::new(0, word.length()),
                &word,
                Some(&dictionary(language)),
                0,
            );
        Ok(guesses
            .map(|list| list.iter().take(8).map(|s| s.to_string()).collect())
            .unwrap_or_default())
    }
    pub fn add(_language: &str, word: &str) -> Result<()> {
        let _guard = lock();
        NSSpellChecker::sharedSpellChecker().learnWord(&NSString::from_str(word));
        Ok(())
    }
}
#[cfg(target_os = "macos")]
pub use mac_checker::{add, check, languages, suggest};

#[cfg(not(any(windows, target_os = "macos")))]
pub fn languages() -> Result<Vec<String>> {
    Ok(Vec::new())
}
#[cfg(not(any(windows, target_os = "macos")))]
pub fn check(_language: &str, _text: &str) -> Result<Vec<Misspelling>> {
    Err("Spell checking needs Windows or macOS.".into())
}
#[cfg(not(any(windows, target_os = "macos")))]
pub fn suggest(_language: &str, _word: &str) -> Result<Vec<String>> {
    Ok(Vec::new())
}
#[cfg(not(any(windows, target_os = "macos")))]
pub fn add(_language: &str, _word: &str) -> Result<()> {
    Err("Spell checking needs Windows or macOS.".into())
}

#[cfg(all(test, any(windows, target_os = "macos")))]
mod tests {
    use super::*;
    #[test]
    fn misspellings_are_found_with_utf16_offsets_and_suggestions() {
        let languages = languages().unwrap();
        let Some(english) = languages.iter().find(|l| l.starts_with("en")) else {
            return; // No English dictionary on this machine.
        };
        // "বাংলা " is 6 UTF-16 units, so "Thsi" starts at 6.
        let found = check(english, "বাংলা Thsi is a tset.").unwrap();
        let ranges: Vec<_> = found.iter().map(|m| (m.from, m.to)).collect();
        assert!(
            ranges.contains(&(6, 10)) && ranges.contains(&(16, 20)),
            "{ranges:?}"
        );
        assert!(!ranges.contains(&(13, 15)), "{ranges:?}");
        assert!(suggest(english, "tset")
            .unwrap()
            .iter()
            .any(|s| s == "test"));
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn dialects_keep_their_own_spelling() {
        let words = |language| {
            check(language, "colour color")
                .unwrap()
                .iter()
                .map(|m| (m.from, m.to))
                .collect::<Vec<_>>()
        };
        assert!(languages().unwrap().contains(&"en-GB".to_string()));
        assert_eq!(words("en-GB"), [(7, 12)]);
        assert_eq!(words("en-US"), [(0, 6)]);
    }
}
