#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

#ifdef _WIN32
#ifndef COBJMACROS
#define COBJMACROS
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <mmsystem.h>
#include <shellapi.h>
#include <commdlg.h>
#include <ole2.h>
#include <wchar.h>
#include "WebView2.h"

#ifndef WAVE_FORMAT_IEEE_FLOAT
#define WAVE_FORMAT_IEEE_FLOAT 0x0003
#endif
#ifndef WAVE_FORMAT_EXTENSIBLE
#define WAVE_FORMAT_EXTENSIBLE 0xFFFE
#endif

static void copy_cstr(char *dst, size_t cap, const uint8_t *src, size_t len) {
    if (cap == 0) return;
    size_t n = len < (cap - 1) ? len : (cap - 1);
    if (n > 0 && src != NULL) memcpy(dst, src, n);
    dst[n] = '\0';
}

static int copy_cstr_exact(char *dst, size_t cap, const uint8_t *src, size_t len) {
    if (cap == 0 || len >= cap) return -1;
    if (len > 0 && src == NULL) return -1;
    if (len > 0) memcpy(dst, src, len);
    dst[len] = '\0';
    return 0;
}

static int ssb_has_ctrl_chars(const char *s, size_t len) {
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)s[i];
        if (c < 0x20 || c == 0x7F) return 1;
    }
    return 0;
}

static unsigned char ssb_ascii_lower(unsigned char c) {
    return (c >= 'A' && c <= 'Z') ? (unsigned char)(c + ('a' - 'A')) : c;
}

static int ssb_starts_with_ci(const char *s, size_t len, const char *prefix) {
    size_t plen = strlen(prefix);
    if (len < plen) return 0;
    for (size_t i = 0; i < plen; i++) {
        if (ssb_ascii_lower((unsigned char)s[i]) != ssb_ascii_lower((unsigned char)prefix[i])) {
            return 0;
        }
    }
    return 1;
}

static int ssb_is_safe_http_url(const char *url, size_t len, int require_https) {
    if (!url || len == 0) return 0;
    if (ssb_has_ctrl_chars(url, len)) return 0;
    size_t scheme_len = 0;
    if (ssb_starts_with_ci(url, len, "https://")) {
        scheme_len = 8;
    } else if (!require_https && ssb_starts_with_ci(url, len, "http://")) {
        scheme_len = 7;
    } else {
        return 0;
    }
    if (len <= scheme_len) return 0;
    size_t auth_end = scheme_len;
    while (auth_end < len) {
        char c = url[auth_end];
        if (c == '/' || c == '?' || c == '#') break;
        if (c == ' ' || c == '\\' || c == '"' || c == '\'' || c == '<' || c == '>') return 0;
        auth_end++;
    }
    if (auth_end == scheme_len) return 0;
    char first = url[scheme_len];
    if (first == ':' || first == '@') return 0;
    return 1;
}

static int ssb_is_valid_http_method(const char *m, size_t len) {
    if (!m || len == 0 || len > 16) return 0;
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)m[i];
        if (c < 'A' || c > 'Z') return 0;
    }
    return 1;
}

static int ssb_is_valid_yt_id(const char *vid, size_t len) {
    if (!vid || len == 0 || len > 64) return 0;
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)vid[i];
        int ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_';
        if (!ok) return 0;
    }
    return 1;
}

static int ssb_utf8_to_wide_buf(const char *src, size_t len, wchar_t *dst, size_t cap) {
    if (!dst || cap == 0) return -1;
    if (!src || len == 0) {
        dst[0] = L'\0';
        return 0;
    }
    if (len > (size_t)INT_MAX) return -1;
    int need = MultiByteToWideChar(CP_UTF8, 0, src, (int)len, NULL, 0);
    if (need <= 0 || (size_t)(need + 1) > cap) return -1;
    int wrote = MultiByteToWideChar(CP_UTF8, 0, src, (int)len, dst, need);
    if (wrote <= 0) return -1;
    dst[wrote] = L'\0';
    return wrote;
}

static int ssb_cmdline_append_ch(char *dst, size_t cap, size_t *pos, char ch) {
    if (*pos + 1 >= cap) return -1;
    dst[(*pos)++] = ch;
    dst[*pos] = '\0';
    return 0;
}

/* Windows CommandLineToArgvW / MSVCRT argument quoting. */
static int ssb_cmdline_append_arg(char *dst, size_t cap, size_t *pos, const char *arg) {
    if (!arg) return -1;
    if (*pos > 0) {
        if (ssb_cmdline_append_ch(dst, cap, pos, ' ') != 0) return -1;
    }
    size_t alen = strlen(arg);
    int need_quote = (alen == 0);
    for (size_t i = 0; i < alen; i++) {
        char c = arg[i];
        if (c == ' ' || c == '\t' || c == '"') {
            need_quote = 1;
            break;
        }
    }
    if (!need_quote) {
        for (size_t i = 0; i < alen; i++) {
            if (ssb_cmdline_append_ch(dst, cap, pos, arg[i]) != 0) return -1;
        }
        return 0;
    }
    if (ssb_cmdline_append_ch(dst, cap, pos, '"') != 0) return -1;
    size_t i = 0;
    while (i < alen) {
        size_t bs = 0;
        while (i < alen && arg[i] == '\\') {
            bs++;
            i++;
        }
        if (i == alen) {
            for (size_t k = 0; k < bs * 2; k++) {
                if (ssb_cmdline_append_ch(dst, cap, pos, '\\') != 0) return -1;
            }
            break;
        }
        if (arg[i] == '"') {
            for (size_t k = 0; k < bs * 2 + 1; k++) {
                if (ssb_cmdline_append_ch(dst, cap, pos, '\\') != 0) return -1;
            }
            if (ssb_cmdline_append_ch(dst, cap, pos, '"') != 0) return -1;
        } else {
            for (size_t k = 0; k < bs; k++) {
                if (ssb_cmdline_append_ch(dst, cap, pos, '\\') != 0) return -1;
            }
            if (ssb_cmdline_append_ch(dst, cap, pos, arg[i]) != 0) return -1;
        }
        i++;
    }
    if (ssb_cmdline_append_ch(dst, cap, pos, '"') != 0) return -1;
    return 0;
}

static void ssb_resolve_curl_exe(char *out_exe, size_t cap) {
    if (!out_exe || cap == 0) return;
    out_exe[0] = '\0';
    char sysdir[MAX_PATH];
    UINT n = GetSystemDirectoryA(sysdir, (UINT)sizeof(sysdir));
    if (n > 0 && n < sizeof(sysdir)) {
        char candidate[MAX_PATH];
        int wr = snprintf(candidate, sizeof(candidate), "%s\\curl.exe", sysdir);
        if (wr > 0 && (size_t)wr < sizeof(candidate)) {
            DWORD attrs = GetFileAttributesA(candidate);
            if (attrs != INVALID_FILE_ATTRIBUTES && !(attrs & FILE_ATTRIBUTE_DIRECTORY)) {
                if ((size_t)wr < cap) {
                    memcpy(out_exe, candidate, (size_t)wr + 1);
                }
            }
        }
    }
}

static int ssb_build_curl_cmdline(
    char *cmdline, size_t cap,
    char *exe_out, size_t exe_cap,
    const char *method,
    const char *timeout_s,
    const char *hdr_path,
    const char *body_path,
    const char *out_path,
    const char *url
) {
    if (!cmdline || cap == 0) return -1;
    cmdline[0] = '\0';
    ssb_resolve_curl_exe(exe_out, exe_cap);
    const char *argv0 = (exe_out && exe_out[0] != '\0') ? exe_out : "curl.exe";
    size_t pos = 0;

    if (ssb_cmdline_append_arg(cmdline, cap, &pos, argv0) != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, "-sS") != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, "--max-time") != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, timeout_s) != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, "--proto") != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, "=http,https") != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, "--proto-redir") != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, "=http,https") != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, "-X") != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, method) != 0) return -1;

    if (hdr_path && hdr_path[0] != '\0') {
        char harg[600];
        int wr = snprintf(harg, sizeof(harg), "@%s", hdr_path);
        if (wr <= 0 || (size_t)wr >= sizeof(harg)) return -1;
        if (ssb_cmdline_append_arg(cmdline, cap, &pos, "-H") != 0) return -1;
        if (ssb_cmdline_append_arg(cmdline, cap, &pos, harg) != 0) return -1;
    }
    if (body_path && body_path[0] != '\0') {
        char barg[600];
        int wr = snprintf(barg, sizeof(barg), "@%s", body_path);
        if (wr <= 0 || (size_t)wr >= sizeof(barg)) return -1;
        if (ssb_cmdline_append_arg(cmdline, cap, &pos, "--data-binary") != 0) return -1;
        if (ssb_cmdline_append_arg(cmdline, cap, &pos, barg) != 0) return -1;
    }
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, "-o") != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, out_path) != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, "-w") != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, "%{http_code}") != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, "--") != 0) return -1;
    if (ssb_cmdline_append_arg(cmdline, cap, &pos, url) != 0) return -1;
    return 0;
}

static int ssb_guid_eq(REFIID a, REFIID b) {
    return memcmp(a, b, sizeof(GUID)) == 0;
}

/* =========================================================================
 * 1. Real Win32 waveIn* Microphone Recorder (16 kHz, 16-bit mono PCM -> WAV)
 * ========================================================================= */
#define SSB_REC_BUFS 4
#define SSB_REC_BUF_BYTES 1600 /* 50 ms at 16 kHz 16-bit mono */
#define SSB_SAMPLE_RATE 16000

static CRITICAL_SECTION g_rec_cs;
static LONG g_rec_cs_init = 0;
static HWAVEIN g_wave_in = NULL;
static WAVEHDR g_rec_hdrs[SSB_REC_BUFS];
static uint8_t g_rec_raw[SSB_REC_BUFS][SSB_REC_BUF_BYTES];
static uint8_t *g_rec_pcm = NULL;
static size_t g_rec_len = 0;
static size_t g_rec_cap = 0;
static volatile LONG g_rec_stopping = 0;
static volatile float g_rec_rms = 0.0f;
static volatile LONG g_rec_active = 0;

static void ensure_rec_cs(void) {
    if (InterlockedCompareExchange(&g_rec_cs_init, 1, 0) == 0) {
        InitializeCriticalSection(&g_rec_cs);
        InterlockedExchange(&g_rec_cs_init, 2);
    } else {
        while (InterlockedCompareExchange(&g_rec_cs_init, 2, 2) != 2) Sleep(1);
    }
}

static float calc_pcm16_rms(const uint8_t *data, size_t len) {
    if (len < 2) return 0.0f;
    size_t samples = len / 2;
    double sum_sq = 0.0;
    for (size_t i = 0; i < samples; i++) {
        int16_t s = (int16_t)((uint16_t)data[i * 2] | ((uint16_t)data[i * 2 + 1] << 8));
        double norm = (double)s / 32768.0;
        sum_sq += norm * norm;
    }
    double rms = sqrt(sum_sq / (double)samples) * 3.5;
    if (rms > 1.0) rms = 1.0;
    if (rms < 0.0) rms = 0.0;
    return (float)rms;
}

static void CALLBACK rec_wave_cb(HWAVEIN hwi, UINT msg, DWORD_PTR inst, DWORD_PTR p1, DWORD_PTR p2) {
    (void)inst; (void)p2;
    if (msg != WIM_DATA) return;
    WAVEHDR *hdr = (WAVEHDR *)p1;
    if (!hdr) return;
    if (hdr->dwBytesRecorded > 0) {
        float lvl = calc_pcm16_rms((const uint8_t *)hdr->lpData, (size_t)hdr->dwBytesRecorded);
        g_rec_rms = lvl;
        EnterCriticalSection(&g_rec_cs);
        size_t need = g_rec_len + (size_t)hdr->dwBytesRecorded;
        if (need > g_rec_cap) {
            size_t next = g_rec_cap == 0 ? (size_t)(SSB_SAMPLE_RATE * 2 * 10) : g_rec_cap * 2;
            while (next < need) next *= 2;
            uint8_t *nb = (uint8_t *)realloc(g_rec_pcm, next);
            if (nb) {
                g_rec_pcm = nb;
                g_rec_cap = next;
            }
        }
        if (g_rec_len + (size_t)hdr->dwBytesRecorded <= g_rec_cap && g_rec_pcm) {
            memcpy(g_rec_pcm + g_rec_len, hdr->lpData, (size_t)hdr->dwBytesRecorded);
            g_rec_len += (size_t)hdr->dwBytesRecorded;
        }
        LeaveCriticalSection(&g_rec_cs);
    }
    if (!g_rec_stopping && hwi) {
        hdr->dwBytesRecorded = 0;
        waveInAddBuffer(hwi, hdr, sizeof(WAVEHDR));
    }
}

static void put_u32_le(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v & 0xFFu);
    p[1] = (uint8_t)((v >> 8) & 0xFFu);
    p[2] = (uint8_t)((v >> 16) & 0xFFu);
    p[3] = (uint8_t)((v >> 24) & 0xFFu);
}

static void put_u16_le(uint8_t *p, uint16_t v) {
    p[0] = (uint8_t)(v & 0xFFu);
    p[1] = (uint8_t)((v >> 8) & 0xFFu);
}

int32_t ssb_win_rec_start(void) {
    ensure_rec_cs();
    if (g_wave_in != NULL) {
        InterlockedExchange(&g_rec_stopping, 1);
        waveInReset(g_wave_in);
        for (int i = 0; i < SSB_REC_BUFS; i++) {
            waveInUnprepareHeader(g_wave_in, &g_rec_hdrs[i], sizeof(WAVEHDR));
        }
        waveInClose(g_wave_in);
        g_wave_in = NULL;
    }

    EnterCriticalSection(&g_rec_cs);
    g_rec_len = 0;
    LeaveCriticalSection(&g_rec_cs);
    g_rec_rms = 0.0f;
    InterlockedExchange(&g_rec_stopping, 0);

    WAVEFORMATEX wfx;
    memset(&wfx, 0, sizeof(wfx));
    wfx.wFormatTag = WAVE_FORMAT_PCM;
    wfx.nChannels = 1;
    wfx.nSamplesPerSec = SSB_SAMPLE_RATE;
    wfx.wBitsPerSample = 16;
    wfx.nBlockAlign = 2;
    wfx.nAvgBytesPerSec = SSB_SAMPLE_RATE * 2;

    MMRESULT res = waveInOpen(&g_wave_in, WAVE_MAPPER, &wfx, (DWORD_PTR)rec_wave_cb, 0, CALLBACK_FUNCTION);
    if (res != MMSYSERR_NOERROR) {
        g_wave_in = NULL;
        InterlockedExchange(&g_rec_active, 0);
        return -(int32_t)res;
    }

    memset(g_rec_hdrs, 0, sizeof(g_rec_hdrs));
    for (int i = 0; i < SSB_REC_BUFS; i++) {
        g_rec_hdrs[i].lpData = (LPSTR)g_rec_raw[i];
        g_rec_hdrs[i].dwBufferLength = SSB_REC_BUF_BYTES;
        waveInPrepareHeader(g_wave_in, &g_rec_hdrs[i], sizeof(WAVEHDR));
        waveInAddBuffer(g_wave_in, &g_rec_hdrs[i], sizeof(WAVEHDR));
    }
    res = waveInStart(g_wave_in);
    if (res != MMSYSERR_NOERROR) {
        InterlockedExchange(&g_rec_stopping, 1);
        waveInReset(g_wave_in);
        for (int i = 0; i < SSB_REC_BUFS; i++) {
            waveInUnprepareHeader(g_wave_in, &g_rec_hdrs[i], sizeof(WAVEHDR));
        }
        waveInClose(g_wave_in);
        g_wave_in = NULL;
        InterlockedExchange(&g_rec_active, 0);
        return -(int32_t)res;
    }
    InterlockedExchange(&g_rec_active, 1);
    return 0;
}

float ssb_win_rec_level(void) {
    return g_rec_active ? g_rec_rms : 0.0f;
}

int64_t ssb_win_rec_ms(void) {
    if (!g_rec_cs_init) return 0;
    ensure_rec_cs();
    EnterCriticalSection(&g_rec_cs);
    int64_t bytes = (int64_t)g_rec_len;
    LeaveCriticalSection(&g_rec_cs);
    return (bytes / 2) * 1000 / SSB_SAMPLE_RATE;
}

int32_t ssb_win_rec_stop(const uint8_t *path_ptr, size_t path_len) {
    ensure_rec_cs();
    InterlockedExchange(&g_rec_stopping, 1);
    InterlockedExchange(&g_rec_active, 0);
    g_rec_rms = 0.0f;

    if (g_wave_in != NULL) {
        waveInStop(g_wave_in);
        waveInReset(g_wave_in);
        Sleep(25);
        for (int i = 0; i < SSB_REC_BUFS; i++) {
            waveInUnprepareHeader(g_wave_in, &g_rec_hdrs[i], sizeof(WAVEHDR));
        }
        waveInClose(g_wave_in);
        g_wave_in = NULL;
    }

    char path[1024];
    copy_cstr(path, sizeof(path), path_ptr, path_len);

    EnterCriticalSection(&g_rec_cs);
    size_t data_len = g_rec_len;
    uint8_t *pcm = g_rec_pcm;
    FILE *fp = fopen(path, "wb");
    if (!fp) {
        LeaveCriticalSection(&g_rec_cs);
        return -1;
    }
    uint8_t hdr[44];
    memcpy(hdr + 0, "RIFF", 4);
    put_u32_le(hdr + 4, (uint32_t)(36u + data_len));
    memcpy(hdr + 8, "WAVEfmt ", 8);
    put_u32_le(hdr + 16, 16u);
    put_u16_le(hdr + 20, 1u);
    put_u16_le(hdr + 22, 1u);
    put_u32_le(hdr + 24, SSB_SAMPLE_RATE);
    put_u32_le(hdr + 28, SSB_SAMPLE_RATE * 2u);
    put_u16_le(hdr + 32, 2u);
    put_u16_le(hdr + 34, 16u);
    memcpy(hdr + 36, "data", 4);
    put_u32_le(hdr + 40, (uint32_t)data_len);
    size_t w1 = fwrite(hdr, 1, 44, fp);
    size_t w2 = (data_len > 0 && pcm) ? fwrite(pcm, 1, data_len, fp) : 0;
    fclose(fp);
    LeaveCriticalSection(&g_rec_cs);

    if (w1 != 44 || w2 != data_len) return -2;
    return (int32_t)(44 + data_len);
}

/* =========================================================================
 * 2. Seekable WAV Playback (winmm.dll waveOut*)
 * ========================================================================= */
#define SSB_PLAY_MAX_WAV_BYTES (64u * 1024u * 1024u)

static CRITICAL_SECTION g_play_cs;
static LONG g_play_cs_init = 0;
static HWAVEOUT g_wave_out = NULL;
static WAVEHDR g_play_hdr;
static WAVEFORMATEX g_play_wfx;
static uint8_t *g_play_pcm = NULL;
static size_t g_play_data_len = 0;
static size_t g_play_offset = 0;
static int32_t g_play_state = 0; /* 0=stopped, 1=playing, 2=paused */
static int64_t g_play_dur_ms = 0;
static int32_t g_play_hdr_prepared = 0;

static void ensure_play_cs(void) {
    if (InterlockedCompareExchange(&g_play_cs_init, 1, 0) == 0) {
        InitializeCriticalSection(&g_play_cs);
        InterlockedExchange(&g_play_cs_init, 2);
    } else {
        while (InterlockedCompareExchange(&g_play_cs_init, 2, 2) != 2) Sleep(1);
    }
}

static uint16_t get_u16_le(const uint8_t *p) {
    return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8));
}

static uint32_t get_u32_le(const uint8_t *p) {
    return (uint32_t)p[0]
        | ((uint32_t)p[1] << 8)
        | ((uint32_t)p[2] << 16)
        | ((uint32_t)p[3] << 24);
}

static int parse_wav_file(
    const char *path_utf8,
    WAVEFORMATEX *out_wfx,
    uint8_t **out_pcm,
    size_t *out_data_len
) {
    wchar_t wpath[4096];
    if (ssb_utf8_to_wide_buf(path_utf8, strlen(path_utf8), wpath, sizeof(wpath) / sizeof(wpath[0])) <= 0) {
        return -1;
    }
    FILE *fp = _wfopen(wpath, L"rb");
    if (!fp) return -1;
    if (fseek(fp, 0, SEEK_END) != 0) { fclose(fp); return -1; }
    long fsz = ftell(fp);
    if (fsz < 12 || (uint64_t)fsz > SSB_PLAY_MAX_WAV_BYTES) { fclose(fp); return -1; }
    if (fseek(fp, 0, SEEK_SET) != 0) { fclose(fp); return -1; }

    size_t flen = (size_t)fsz;
    uint8_t *buf = (uint8_t *)malloc(flen);
    if (!buf) { fclose(fp); return -1; }
    size_t nread = fread(buf, 1, flen, fp);
    fclose(fp);
    if (nread < 12) { free(buf); return -1; }
    if (memcmp(buf, "RIFF", 4) != 0 || memcmp(buf + 8, "WAVE", 4) != 0) {
        free(buf);
        return -2;
    }

    int have_fmt = 0;
    int have_data = 0;
    WAVEFORMATEX wfx;
    memset(&wfx, 0, sizeof(wfx));
    size_t data_off = 0;
    size_t data_len = 0;

    size_t pos = 12;
    while (pos + 8 <= nread) {
        const uint8_t *cid = buf + pos;
        uint32_t csz = get_u32_le(buf + pos + 4);
        size_t payload = pos + 8;
        size_t avail = nread - payload;
        size_t actual_sz = (csz <= avail) ? (size_t)csz : avail;

        if (memcmp(cid, "fmt ", 4) == 0 && actual_sz >= 16) {
            uint16_t tag = get_u16_le(buf + payload + 0);
            uint16_t ch = get_u16_le(buf + payload + 2);
            uint32_t sr = get_u32_le(buf + payload + 4);
            uint32_t abps = get_u32_le(buf + payload + 8);
            uint16_t align = get_u16_le(buf + payload + 12);
            uint16_t bps = get_u16_le(buf + payload + 14);
            if (tag == WAVE_FORMAT_EXTENSIBLE && actual_sz >= 40) {
                static const uint8_t SUB_PCM[16] = {
                    0x01,0x00,0x00,0x00,0x00,0x00,0x10,0x00,0x80,0x00,0x00,0xaa,0x00,0x38,0x9b,0x71
                };
                static const uint8_t SUB_FLT[16] = {
                    0x03,0x00,0x00,0x00,0x00,0x00,0x10,0x00,0x80,0x00,0x00,0xaa,0x00,0x38,0x9b,0x71
                };
                if (memcmp(buf + payload + 24, SUB_PCM, 16) == 0) tag = WAVE_FORMAT_PCM;
                else if (memcmp(buf + payload + 24, SUB_FLT, 16) == 0) tag = WAVE_FORMAT_IEEE_FLOAT;
            }
            if ((tag == WAVE_FORMAT_PCM || tag == WAVE_FORMAT_IEEE_FLOAT) && ch > 0 && sr > 0 && bps > 0) {
                if (align == 0) align = (uint16_t)((ch * bps) / 8u);
                if (align == 0) align = 1;
                if (abps == 0) abps = sr * (uint32_t)align;
                wfx.wFormatTag = tag;
                wfx.nChannels = ch;
                wfx.nSamplesPerSec = sr;
                wfx.nAvgBytesPerSec = abps;
                wfx.nBlockAlign = align;
                wfx.wBitsPerSample = bps;
                wfx.cbSize = 0;
                have_fmt = 1;
            }
        } else if (memcmp(cid, "data", 4) == 0) {
            data_off = payload;
            data_len = actual_sz;
            have_data = 1;
        }

        if (csz > avail) break;
        size_t step = 8u + (size_t)csz + ((size_t)csz & 1u);
        if (step > nread - pos) break;
        pos += step;
    }

    if (!have_fmt || !have_data || data_len == 0) {
        free(buf);
        return -3;
    }
    uint8_t *pcm = (uint8_t *)malloc(data_len);
    if (!pcm) {
        free(buf);
        return -4;
    }
    memcpy(pcm, buf + data_off, data_len);
    free(buf);

    *out_wfx = wfx;
    *out_pcm = pcm;
    *out_data_len = data_len;
    return 0;
}

static void play_close_device_locked(void) {
    if (g_wave_out != NULL) {
        waveOutReset(g_wave_out);
        if (g_play_hdr_prepared) {
            waveOutUnprepareHeader(g_wave_out, &g_play_hdr, sizeof(WAVEHDR));
            g_play_hdr_prepared = 0;
        }
        waveOutClose(g_wave_out);
        g_wave_out = NULL;
    }
}

static int32_t play_open_and_submit_locked(size_t offset, int start_paused) {
    play_close_device_locked();
    if (!g_play_pcm || g_play_data_len == 0) {
        g_play_state = 0;
        g_play_offset = 0;
        return -1;
    }
    size_t align = g_play_wfx.nBlockAlign ? (size_t)g_play_wfx.nBlockAlign : 1u;
    if (offset > g_play_data_len) offset = g_play_data_len;
    offset -= offset % align;
    size_t rem = g_play_data_len - offset;
    if (rem == 0) {
        g_play_offset = g_play_data_len;
        g_play_state = 0;
        return 0;
    }
    if (rem > (size_t)0xFFFFFFFFu) rem = (size_t)0xFFFFFFFFu;

    MMRESULT res = waveOutOpen(&g_wave_out, WAVE_MAPPER, &g_play_wfx, 0, 0, CALLBACK_NULL);
    if (res != MMSYSERR_NOERROR) {
        g_wave_out = NULL;
        g_play_state = 0;
        return -(int32_t)res;
    }
    if (start_paused) {
        waveOutPause(g_wave_out);
    }

    memset(&g_play_hdr, 0, sizeof(g_play_hdr));
    g_play_hdr.lpData = (LPSTR)(g_play_pcm + offset);
    g_play_hdr.dwBufferLength = (DWORD)rem;
    res = waveOutPrepareHeader(g_wave_out, &g_play_hdr, sizeof(WAVEHDR));
    if (res != MMSYSERR_NOERROR) {
        waveOutClose(g_wave_out);
        g_wave_out = NULL;
        g_play_state = 0;
        return -(int32_t)res;
    }
    g_play_hdr_prepared = 1;
    g_play_offset = offset;
    res = waveOutWrite(g_wave_out, &g_play_hdr, sizeof(WAVEHDR));
    if (res != MMSYSERR_NOERROR) {
        play_close_device_locked();
        g_play_state = 0;
        return -(int32_t)res;
    }
    g_play_state = start_paused ? 2 : 1;
    return 0;
}

static size_t play_update_and_pos_locked(void) {
    if (!g_play_pcm || g_play_data_len == 0) return 0;
    if (g_play_state == 0) {
        return g_play_offset <= g_play_data_len ? g_play_offset : g_play_data_len;
    }
    if (!g_wave_out) {
        g_play_state = 0;
        return g_play_offset;
    }
    if (g_play_state == 1 && (g_play_hdr.dwFlags & WHDR_DONE) != 0) {
        play_close_device_locked();
        g_play_state = 0;
        g_play_offset = g_play_data_len;
        return g_play_data_len;
    }
    MMTIME mmt;
    memset(&mmt, 0, sizeof(mmt));
    mmt.wType = TIME_BYTES;
    size_t delta = 0;
    if (waveOutGetPosition(g_wave_out, &mmt, sizeof(mmt)) == MMSYSERR_NOERROR) {
        if (mmt.wType == TIME_BYTES) {
            delta = (size_t)mmt.u.cb;
        } else if (mmt.wType == TIME_SAMPLES) {
            delta = (size_t)mmt.u.sample * (size_t)(g_play_wfx.nBlockAlign ? g_play_wfx.nBlockAlign : 1u);
        } else if (mmt.wType == TIME_MS) {
            delta = (size_t)(((double)mmt.u.ms * (double)g_play_wfx.nAvgBytesPerSec) / 1000.0);
        }
    }
    size_t pos = g_play_offset + delta;
    if (pos > g_play_data_len) pos = g_play_data_len;
    return pos;
}

int32_t ssb_win_play_start(const uint8_t *path_ptr, size_t path_len, int64_t duration_ms) {
    char path[1024];
    if (copy_cstr_exact(path, sizeof(path), path_ptr, path_len) != 0 || path[0] == '\0') {
        return -1;
    }
    WAVEFORMATEX wfx;
    uint8_t *pcm = NULL;
    size_t data_len = 0;
    int prc = parse_wav_file(path, &wfx, &pcm, &data_len);
    if (prc != 0) {
        return prc;
    }
    int64_t dur_ms = 0;
    if (wfx.nAvgBytesPerSec > 0) {
        dur_ms = (int64_t)(((uint64_t)data_len * 1000ULL) / (uint64_t)wfx.nAvgBytesPerSec);
    }
    if (dur_ms <= 0 && duration_ms > 0) {
        dur_ms = duration_ms;
    }

    ensure_play_cs();
    EnterCriticalSection(&g_play_cs);
    play_close_device_locked();
    free(g_play_pcm);
    g_play_wfx = wfx;
    g_play_pcm = pcm;
    g_play_data_len = data_len;
    g_play_offset = 0;
    g_play_dur_ms = dur_ms;
    int32_t rc = play_open_and_submit_locked(0, 0);
    LeaveCriticalSection(&g_play_cs);
    return rc;
}

int32_t ssb_win_play_wav(const uint8_t *path_ptr, size_t path_len) {
    return ssb_win_play_start(path_ptr, path_len, 0);
}

int32_t ssb_win_play_seek(float progress) {
    if (isnan(progress)) return -1;
    ensure_play_cs();
    EnterCriticalSection(&g_play_cs);
    if (!g_play_pcm || g_play_data_len == 0) {
        LeaveCriticalSection(&g_play_cs);
        return -1;
    }
    double p = (double)progress;
    if (p < 0.0) p = 0.0;
    if (p > 1.0) p = 1.0;
    size_t align = g_play_wfx.nBlockAlign ? (size_t)g_play_wfx.nBlockAlign : 1u;
    size_t off = (size_t)(p * (double)g_play_data_len);
    off -= off % align;
    if (off > g_play_data_len) off = g_play_data_len - (g_play_data_len % align);

    int32_t rc = 0;
    if (g_play_state == 1) {
        if (off >= g_play_data_len) {
            play_close_device_locked();
            g_play_offset = g_play_data_len;
            g_play_state = 0;
        } else {
            rc = play_open_and_submit_locked(off, 0);
        }
    } else if (g_play_state == 2) {
        if (off >= g_play_data_len) {
            play_close_device_locked();
            g_play_offset = g_play_data_len;
            g_play_state = 0;
        } else {
            rc = play_open_and_submit_locked(off, 1);
        }
    } else {
        g_play_offset = off;
    }
    LeaveCriticalSection(&g_play_cs);
    return rc;
}

int32_t ssb_win_play_pause(void) {
    ensure_play_cs();
    EnterCriticalSection(&g_play_cs);
    int32_t rc = -1;
    if (g_play_state == 1 && g_wave_out) {
        if ((g_play_hdr.dwFlags & WHDR_DONE) != 0) {
            play_close_device_locked();
            g_play_state = 0;
            g_play_offset = g_play_data_len;
            rc = -1;
        } else if (waveOutPause(g_wave_out) == MMSYSERR_NOERROR) {
            g_play_state = 2;
            rc = 0;
        }
    } else if (g_play_state == 2) {
        rc = 0;
    }
    LeaveCriticalSection(&g_play_cs);
    return rc;
}

int32_t ssb_win_play_resume(void) {
    ensure_play_cs();
    EnterCriticalSection(&g_play_cs);
    int32_t rc = -1;
    if (g_play_state == 2 && g_wave_out) {
        if (waveOutRestart(g_wave_out) == MMSYSERR_NOERROR) {
            g_play_state = 1;
            rc = 0;
        }
    } else if (g_play_state == 1) {
        rc = 0;
    } else if (g_play_state == 0 && g_play_pcm && g_play_data_len > 0) {
        size_t off = (g_play_offset < g_play_data_len) ? g_play_offset : 0;
        rc = play_open_and_submit_locked(off, 0);
    }
    LeaveCriticalSection(&g_play_cs);
    return rc;
}

int32_t ssb_win_play_stop(void) {
    ensure_play_cs();
    EnterCriticalSection(&g_play_cs);
    play_close_device_locked();
    g_play_state = 0;
    g_play_offset = 0;
    LeaveCriticalSection(&g_play_cs);
    return 0;
}

int32_t ssb_win_play_state(void) {
    if (!g_play_cs_init) return 0;
    ensure_play_cs();
    EnterCriticalSection(&g_play_cs);
    (void)play_update_and_pos_locked();
    int32_t st = g_play_state;
    LeaveCriticalSection(&g_play_cs);
    return st;
}

float ssb_win_play_progress(void) {
    if (!g_play_cs_init) return 0.0f;
    ensure_play_cs();
    EnterCriticalSection(&g_play_cs);
    if (!g_play_pcm || g_play_data_len == 0) {
        LeaveCriticalSection(&g_play_cs);
        return 0.0f;
    }
    size_t pos = play_update_and_pos_locked();
    double r = (double)pos / (double)g_play_data_len;
    LeaveCriticalSection(&g_play_cs);
    if (r < 0.0) return 0.0f;
    if (r > 1.0) return 1.0f;
    return (float)r;
}

int64_t ssb_win_play_duration_ms(void) {
    if (!g_play_cs_init) return 0;
    ensure_play_cs();
    EnterCriticalSection(&g_play_cs);
    int64_t d = g_play_dur_ms;
    LeaveCriticalSection(&g_play_cs);
    return d;
}

/* =========================================================================
 * 2a. Native Windows Save / Open File Dialogs (comdlg32.dll)
 * ========================================================================= */
static int32_t wide_path_to_utf8_buf(const wchar_t *wpath, uint8_t *out_buf, size_t out_cap) {
    if (!out_buf || out_cap == 0) return -1;
    int need = WideCharToMultiByte(CP_UTF8, 0, wpath, -1, NULL, 0, NULL, NULL);
    if (need <= 0) return -1;
    if ((size_t)need > out_cap) return -2;
    int wrote = WideCharToMultiByte(CP_UTF8, 0, wpath, -1, (LPSTR)out_buf, (int)out_cap, NULL, NULL);
    if (wrote <= 0) return -1;
    return wrote - 1; /* byte length excluding trailing NUL */
}

static HWND get_app_hwnd(void);

int32_t ssb_win_file_dialog_save(
    const uint8_t *default_name_ptr, size_t default_name_len,
    uint8_t *out_buf, size_t out_cap
) {
    if (!out_buf || out_cap == 0) return -1;
    wchar_t wpath[4096];
    wpath[0] = L'\0';
    if (default_name_ptr && default_name_len > 0) {
        char def_utf8[1024];
        if (copy_cstr_exact(def_utf8, sizeof(def_utf8), default_name_ptr, default_name_len) == 0 &&
            !ssb_has_ctrl_chars(def_utf8, default_name_len)) {
            (void)ssb_utf8_to_wide_buf(def_utf8, default_name_len, wpath, sizeof(wpath) / sizeof(wpath[0]));
        }
    }
    OPENFILENAMEW ofn;
    memset(&ofn, 0, sizeof(ofn));
    ofn.lStructSize = sizeof(ofn);
    ofn.hwndOwner = get_app_hwnd();
    ofn.lpstrFilter = L"JSON Files (*.json)\0*.json\0All Files (*.*)\0*.*\0";
    ofn.nFilterIndex = 1;
    ofn.lpstrFile = wpath;
    ofn.nMaxFile = (DWORD)(sizeof(wpath) / sizeof(wpath[0]));
    ofn.lpstrDefExt = L"json";
    ofn.Flags = OFN_NOCHANGEDIR | OFN_PATHMUSTEXIST | OFN_OVERWRITEPROMPT;

    if (!GetSaveFileNameW(&ofn)) {
        DWORD err = CommDlgExtendedError();
        return err == 0 ? 0 : -(int32_t)err;
    }
    return wide_path_to_utf8_buf(wpath, out_buf, out_cap);
}

int32_t ssb_win_file_dialog_open(uint8_t *out_buf, size_t out_cap) {
    if (!out_buf || out_cap == 0) return -1;
    wchar_t wpath[4096];
    wpath[0] = L'\0';

    OPENFILENAMEW ofn;
    memset(&ofn, 0, sizeof(ofn));
    ofn.lStructSize = sizeof(ofn);
    ofn.hwndOwner = get_app_hwnd();
    ofn.lpstrFilter = L"JSON Files (*.json)\0*.json\0All Files (*.*)\0*.*\0";
    ofn.nFilterIndex = 1;
    ofn.lpstrFile = wpath;
    ofn.nMaxFile = (DWORD)(sizeof(wpath) / sizeof(wpath[0]));
    ofn.Flags = OFN_NOCHANGEDIR | OFN_PATHMUSTEXIST | OFN_FILEMUSTEXIST;

    if (!GetOpenFileNameW(&ofn)) {
        DWORD err = CommDlgExtendedError();
        return err == 0 ? 0 : -(int32_t)err;
    }
    return wide_path_to_utf8_buf(wpath, out_buf, out_cap);
}

int64_t ssb_win_now_ms(void) {
    FILETIME ft;
    GetSystemTimeAsFileTime(&ft);
    ULARGE_INTEGER uli;
    uli.LowPart = ft.dwLowDateTime;
    uli.HighPart = ft.dwHighDateTime;
    const uint64_t EPOCH_DIFF = 116444736000000000ULL;
    if (uli.QuadPart < EPOCH_DIFF) return 0;
    return (int64_t)((uli.QuadPart - EPOCH_DIFF) / 10000ULL);
}

int32_t ssb_win_open_url(const uint8_t *url_ptr, size_t url_len) {
    char url[2048];
    if (copy_cstr_exact(url, sizeof(url), url_ptr, url_len) != 0) return -1;
    if (!ssb_is_safe_http_url(url, url_len, 0)) return -1;
    wchar_t wurl[2048];
    if (ssb_utf8_to_wide_buf(url, url_len, wurl, sizeof(wurl) / sizeof(wurl[0])) <= 0) return -1;
    HINSTANCE h = ShellExecuteW(NULL, L"open", wurl, NULL, NULL, SW_SHOWNORMAL);
    return ((intptr_t)h > 32) ? 0 : -1;
}

int32_t ssb_win_clipboard_set(const uint8_t *utf8_ptr, size_t utf8_len) {
    if (!utf8_ptr || utf8_len == 0) return -1;
    char *tmp = (char *)malloc(utf8_len + 1);
    if (!tmp) return -1;
    memcpy(tmp, utf8_ptr, utf8_len);
    tmp[utf8_len] = '\0';
    int wlen = MultiByteToWideChar(CP_UTF8, 0, tmp, -1, NULL, 0);
    if (wlen <= 0) { free(tmp); return -1; }
    HGLOBAL hmem = GlobalAlloc(GMEM_MOVEABLE, (size_t)wlen * sizeof(wchar_t));
    if (!hmem) { free(tmp); return -1; }
    wchar_t *dst = (wchar_t *)GlobalLock(hmem);
    if (!dst) { GlobalFree(hmem); free(tmp); return -1; }
    MultiByteToWideChar(CP_UTF8, 0, tmp, -1, dst, wlen);
    GlobalUnlock(hmem);
    free(tmp);
    if (!OpenClipboard(NULL)) { GlobalFree(hmem); return -1; }
    EmptyClipboard();
    if (!SetClipboardData(CF_UNICODETEXT, hmem)) {
        CloseClipboard();
        GlobalFree(hmem);
        return -1;
    }
    CloseClipboard();
    return 0;
}

/* =========================================================================
 * 2b. Non-Blocking Background HTTP Worker (curl.exe via CreateThread)
 * ========================================================================= */
#define SSB_HTTP_MAX_JOBS 8
typedef struct SsbHttpJob {
    LONG used;
    LONG state;         /* 0=idle, 1=running, 2=done, 3=canceled, -1=error */
    LONG canceled;      /* 1 once ssb_win_http_cancel has been called */
    LONG released;      /* 1 once ssb_win_http_release has been called */
    LONG thread_active; /* 1 while worker thread is still executing */
    HANDLE proc;        /* active curl.exe handle while running, guarded by g_http_cs */
    int32_t status;     /* HTTP status code */
    int32_t gemini_mode; /* 0=plain, 1=clip, 2=free_analyze, 3=transcribe */
    char curl_exe[MAX_PATH];
    char cmdline[4096];
    char out_path[512];
    char hdr_path[512];
    char body_path[512];
    char wav_path[512];
    char prompt_path[512];
    char video_url[512];
    int64_t start_sec;
    int64_t end_sec;
} SsbHttpJob;

static SsbHttpJob g_http_jobs[SSB_HTTP_MAX_JOBS];
static CRITICAL_SECTION g_http_cs;
static LONG g_http_cs_init = 0;

static void ensure_http_cs(void) {
    if (InterlockedCompareExchange(&g_http_cs_init, 1, 0) == 0) {
        InitializeCriticalSection(&g_http_cs);
        InterlockedExchange(&g_http_cs_init, 2);
    } else {
        while (InterlockedCompareExchange(&g_http_cs_init, 2, 2) != 2) Sleep(1);
    }
}

static void write_json_escaped(FILE *fp, const char *s, size_t len) {
    for (size_t i = 0; i < len; i++) {
        unsigned char ch = (unsigned char)s[i];
        if (ch == '"') fputs("\\\"", fp);
        else if (ch == '\\') fputs("\\\\", fp);
        else if (ch == '\n') fputs("\\n", fp);
        else if (ch == '\r') fputs("\\r", fp);
        else if (ch == '\t') fputs("\\t", fp);
        else if (ch >= 0x20) fputc((int)ch, fp);
    }
}

static void write_base64_file(FILE *out, const uint8_t *data, size_t n) {
    static const char A[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    char buf[4096];
    size_t bp = 0;
    for (size_t i = 0; i < n; i += 3) {
        uint32_t b0 = data[i];
        int h1 = (i + 1 < n);
        int h2 = (i + 2 < n);
        uint32_t b1 = h1 ? data[i + 1] : 0u;
        uint32_t b2 = h2 ? data[i + 2] : 0u;
        uint32_t t = (b0 << 16) | (b1 << 8) | b2;
        buf[bp++] = A[(t >> 18) & 0x3Fu];
        buf[bp++] = A[(t >> 12) & 0x3Fu];
        buf[bp++] = h1 ? A[(t >> 6) & 0x3Fu] : '=';
        buf[bp++] = h2 ? A[t & 0x3Fu] : '=';
        if (bp >= sizeof(buf) - 4) {
            fwrite(buf, 1, bp, out);
            bp = 0;
        }
    }
    if (bp > 0) fwrite(buf, 1, bp, out);
}

static int stage_gemini_body_bg(const SsbHttpJob *job) {
    FILE *wfp = fopen(job->wav_path, "rb");
    if (!wfp) return -1;
    fseek(wfp, 0, SEEK_END);
    long wsz = ftell(wfp);
    fseek(wfp, 0, SEEK_SET);
    if (wsz <= 44 || wsz > 16 * 1024 * 1024) { fclose(wfp); return -1; }
    uint8_t *wav = (uint8_t *)malloc((size_t)wsz);
    if (!wav) { fclose(wfp); return -1; }
    size_t wr = fread(wav, 1, (size_t)wsz, wfp);
    fclose(wfp);
    if (wr == 0) { free(wav); return -1; }

    char *prompt = NULL;
    size_t plen = 0;
    FILE *pfp = fopen(job->prompt_path, "rb");
    if (pfp) {
        fseek(pfp, 0, SEEK_END);
        long psz = ftell(pfp);
        fseek(pfp, 0, SEEK_SET);
        if (psz > 0 && psz < 262144) {
            prompt = (char *)malloc((size_t)psz + 1);
            if (prompt) {
                plen = fread(prompt, 1, (size_t)psz, pfp);
                prompt[plen] = '\0';
            }
        }
        fclose(pfp);
    }

    FILE *bfp = fopen(job->body_path, "wb");
    if (!bfp) { free(wav); free(prompt); return -1; }

    fputs("{\"contents\":[{\"role\":\"user\",\"parts\":[", bfp);
    if (job->gemini_mode == 1) {
        fputs("{\"fileData\":{\"fileUri\":\"", bfp);
        write_json_escaped(bfp, job->video_url, strlen(job->video_url));
        fprintf(bfp, "\"},\"videoMetadata\":{\"startOffset\":\"%llds\",\"endOffset\":\"%llds\"}},",
            (long long)job->start_sec, (long long)job->end_sec);
    }
    fputs("{\"inlineData\":{\"mimeType\":\"audio/wav\",\"data\":\"", bfp);
    write_base64_file(bfp, wav, wr);
    fputs("\"}},{\"text\":\"", bfp);
    if (prompt && plen > 0) write_json_escaped(bfp, prompt, plen);
    if (job->gemini_mode == 3) {
        fputs("\"}]}],\"generationConfig\":{\"temperature\":0.0}}", bfp);
    } else {
        fputs("\"}]}],\"generationConfig\":{\"temperature\":0.2,\"responseMimeType\":\"application/json\"}}", bfp);
    }
    fclose(bfp);
    free(wav);
    free(prompt);
    return 0;
}

static DWORD WINAPI http_job_thread(LPVOID param) {
    SsbHttpJob *job = (SsbHttpJob *)param;
    int failed = 0;
    int32_t http_code = 0;
    DWORD exit_code = 1;

    if (job->gemini_mode > 0) {
        if (InterlockedCompareExchange(&job->canceled, 0, 0) != 0) {
            goto finish;
        }
        if (stage_gemini_body_bg(job) != 0) {
            failed = 1;
            goto finish;
        }
    }

    if (InterlockedCompareExchange(&job->canceled, 0, 0) != 0) {
        goto finish;
    }

    STARTUPINFOA si;
    PROCESS_INFORMATION pi;
    memset(&si, 0, sizeof(si));
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    memset(&pi, 0, sizeof(pi));

    /* Capture stdout (the %{http_code} written by -w) via an anonymous pipe */
    SECURITY_ATTRIBUTES sa;
    sa.nLength = sizeof(sa);
    sa.lpSecurityDescriptor = NULL;
    sa.bInheritHandle = TRUE;
    HANDLE rd = NULL, wr = NULL;
    if (CreatePipe(&rd, &wr, &sa, 0)) {
        SetHandleInformation(rd, HANDLE_FLAG_INHERIT, 0);
        si.dwFlags |= STARTF_USESTDHANDLES;
        si.hStdOutput = wr;
        si.hStdError = wr;
        si.hStdInput = NULL;
    }

    if (InterlockedCompareExchange(&job->canceled, 0, 0) != 0) {
        if (wr) CloseHandle(wr);
        if (rd) CloseHandle(rd);
        goto finish;
    }

    const char *app = (job->curl_exe[0] != '\0') ? job->curl_exe : NULL;
    BOOL ok = CreateProcessA(app, job->cmdline, NULL, NULL, wr != NULL, CREATE_NO_WINDOW, NULL, NULL, &si, &pi);
    if (wr) CloseHandle(wr);
    if (!ok) {
        if (rd) CloseHandle(rd);
        failed = 1;
        goto finish;
    }

    int already_canceled = 0;
    EnterCriticalSection(&g_http_cs);
    if (job->canceled) {
        already_canceled = 1;
        TerminateProcess(pi.hProcess, 1);
    } else {
        job->proc = pi.hProcess;
    }
    LeaveCriticalSection(&g_http_cs);

    if (already_canceled) {
        if (rd) CloseHandle(rd);
        WaitForSingleObject(pi.hProcess, 2000);
        CloseHandle(pi.hProcess);
        CloseHandle(pi.hThread);
        goto finish;
    }

    char code_buf[64];
    DWORD total = 0;
    if (rd) {
        DWORD got = 0;
        while (total < sizeof(code_buf) - 1 && ReadFile(rd, code_buf + total, sizeof(code_buf) - 1 - total, &got, NULL) && got > 0) {
            total += got;
        }
        CloseHandle(rd);
    }
    code_buf[total] = '\0';

    WaitForSingleObject(pi.hProcess, 65000);
    GetExitCodeProcess(pi.hProcess, &exit_code);

    EnterCriticalSection(&g_http_cs);
    job->proc = NULL;
    LeaveCriticalSection(&g_http_cs);
    CloseHandle(pi.hProcess);
    CloseHandle(pi.hThread);

    http_code = atoi(code_buf);
    if (exit_code != 0 && http_code == 0) {
        failed = 1;
    }

finish:
    EnterCriticalSection(&g_http_cs);
    if (job->canceled) {
        job->state = 3; /* canceled; ignore stale completion */
    } else if (failed) {
        job->status = -1;
        job->state = -1;
    } else {
        job->status = http_code;
        job->state = 2;
    }
    job->thread_active = 0;
    if (job->released) {
        job->state = 0;
        job->canceled = 0;
        job->released = 0;
        job->proc = NULL;
        job->used = 0;
    }
    LeaveCriticalSection(&g_http_cs);
    return 0;
}

int32_t ssb_win_http_start(
    const uint8_t *method_ptr, size_t method_len,
    const uint8_t *url_ptr, size_t url_len,
    const uint8_t *hdr_path_ptr, size_t hdr_path_len,
    const uint8_t *body_path_ptr, size_t body_path_len,
    const uint8_t *out_path_ptr, size_t out_path_len
) {
    char method[32], url[1024], hdr_path[512], body_path[512], out_path[512];
    if (copy_cstr_exact(method, sizeof(method), method_ptr, method_len) != 0 ||
        copy_cstr_exact(url, sizeof(url), url_ptr, url_len) != 0 ||
        copy_cstr_exact(hdr_path, sizeof(hdr_path), hdr_path_ptr, hdr_path_len) != 0 ||
        copy_cstr_exact(body_path, sizeof(body_path), body_path_ptr, body_path_len) != 0 ||
        copy_cstr_exact(out_path, sizeof(out_path), out_path_ptr, out_path_len) != 0) {
        return -1;
    }
    if (!ssb_is_valid_http_method(method, method_len) ||
        !ssb_is_safe_http_url(url, url_len, 0) ||
        ssb_has_ctrl_chars(hdr_path, hdr_path_len) ||
        ssb_has_ctrl_chars(body_path, body_path_len) ||
        out_path_len == 0 ||
        ssb_has_ctrl_chars(out_path, out_path_len)) {
        return -1;
    }

    ensure_http_cs();
    int slot = -1;
    EnterCriticalSection(&g_http_cs);
    for (int i = 0; i < SSB_HTTP_MAX_JOBS; i++) {
        if (!g_http_jobs[i].used) {
            g_http_jobs[i].used = 1;
            g_http_jobs[i].state = 1;
            g_http_jobs[i].canceled = 0;
            g_http_jobs[i].released = 0;
            g_http_jobs[i].thread_active = 1;
            g_http_jobs[i].proc = NULL;
            g_http_jobs[i].status = 0;
            slot = i;
            break;
        }
    }
    LeaveCriticalSection(&g_http_cs);
    if (slot < 0) return -1;

    SsbHttpJob *job = &g_http_jobs[slot];
    job->gemini_mode = 0;
    snprintf(job->out_path, sizeof(job->out_path), "%s", out_path);
    const char *timeout_s = (body_path[0] != '\0') ? "60" : "30";
    if (ssb_build_curl_cmdline(
            job->cmdline, sizeof(job->cmdline),
            job->curl_exe, sizeof(job->curl_exe),
            method, timeout_s, hdr_path, body_path, out_path, url) != 0) {
        EnterCriticalSection(&g_http_cs);
        job->thread_active = 0;
        job->state = 0;
        job->canceled = 0;
        job->released = 0;
        job->proc = NULL;
        job->used = 0;
        LeaveCriticalSection(&g_http_cs);
        return -1;
    }
    HANDLE th = CreateThread(NULL, 0, http_job_thread, job, 0, NULL);
    if (!th) {
        EnterCriticalSection(&g_http_cs);
        job->thread_active = 0;
        job->state = 0;
        job->canceled = 0;
        job->released = 0;
        job->proc = NULL;
        job->used = 0;
        LeaveCriticalSection(&g_http_cs);
        return -1;
    }
    CloseHandle(th);
    return slot + 1;
}

int32_t ssb_win_http_start_gemini_audio(
    const uint8_t *url_ptr, size_t url_len,
    const uint8_t *hdr_path_ptr, size_t hdr_path_len,
    const uint8_t *wav_path_ptr, size_t wav_path_len,
    const uint8_t *video_url_ptr, size_t video_url_len,
    int64_t start_sec, int64_t end_sec,
    const uint8_t *prompt_path_ptr, size_t prompt_path_len,
    const uint8_t *body_path_ptr, size_t body_path_len,
    const uint8_t *out_path_ptr, size_t out_path_len,
    int32_t mode
) {
    char url[1024], hdr_path[512], wav_path[512], video_url[512];
    char prompt_path[512], body_path[512], out_path[512];
    if (copy_cstr_exact(url, sizeof(url), url_ptr, url_len) != 0 ||
        copy_cstr_exact(hdr_path, sizeof(hdr_path), hdr_path_ptr, hdr_path_len) != 0 ||
        copy_cstr_exact(wav_path, sizeof(wav_path), wav_path_ptr, wav_path_len) != 0 ||
        copy_cstr_exact(video_url, sizeof(video_url), video_url_ptr, video_url_len) != 0 ||
        copy_cstr_exact(prompt_path, sizeof(prompt_path), prompt_path_ptr, prompt_path_len) != 0 ||
        copy_cstr_exact(body_path, sizeof(body_path), body_path_ptr, body_path_len) != 0 ||
        copy_cstr_exact(out_path, sizeof(out_path), out_path_ptr, out_path_len) != 0) {
        return -1;
    }
    if (!ssb_is_safe_http_url(url, url_len, 0) ||
        ssb_has_ctrl_chars(hdr_path, hdr_path_len) ||
        ssb_has_ctrl_chars(wav_path, wav_path_len) ||
        ssb_has_ctrl_chars(video_url, video_url_len) ||
        (video_url_len > 0 && !ssb_is_safe_http_url(video_url, video_url_len, 0)) ||
        ssb_has_ctrl_chars(prompt_path, prompt_path_len) ||
        body_path_len == 0 || ssb_has_ctrl_chars(body_path, body_path_len) ||
        out_path_len == 0 || ssb_has_ctrl_chars(out_path, out_path_len)) {
        return -1;
    }

    ensure_http_cs();
    int slot = -1;
    EnterCriticalSection(&g_http_cs);
    for (int i = 0; i < SSB_HTTP_MAX_JOBS; i++) {
        if (!g_http_jobs[i].used) {
            g_http_jobs[i].used = 1;
            g_http_jobs[i].state = 1;
            g_http_jobs[i].canceled = 0;
            g_http_jobs[i].released = 0;
            g_http_jobs[i].thread_active = 1;
            g_http_jobs[i].proc = NULL;
            g_http_jobs[i].status = 0;
            slot = i;
            break;
        }
    }
    LeaveCriticalSection(&g_http_cs);
    if (slot < 0) return -1;

    SsbHttpJob *job = &g_http_jobs[slot];
    job->gemini_mode = mode;
    job->start_sec = start_sec;
    job->end_sec = end_sec;
    snprintf(job->hdr_path, sizeof(job->hdr_path), "%s", hdr_path);
    snprintf(job->wav_path, sizeof(job->wav_path), "%s", wav_path);
    snprintf(job->video_url, sizeof(job->video_url), "%s", video_url);
    snprintf(job->prompt_path, sizeof(job->prompt_path), "%s", prompt_path);
    snprintf(job->body_path, sizeof(job->body_path), "%s", body_path);
    snprintf(job->out_path, sizeof(job->out_path), "%s", out_path);

    if (ssb_build_curl_cmdline(
            job->cmdline, sizeof(job->cmdline),
            job->curl_exe, sizeof(job->curl_exe),
            "POST", "60", job->hdr_path, job->body_path, job->out_path, url) != 0) {
        EnterCriticalSection(&g_http_cs);
        job->thread_active = 0;
        job->state = 0;
        job->canceled = 0;
        job->released = 0;
        job->proc = NULL;
        job->used = 0;
        LeaveCriticalSection(&g_http_cs);
        return -1;
    }
    HANDLE th = CreateThread(NULL, 0, http_job_thread, job, 0, NULL);
    if (!th) {
        EnterCriticalSection(&g_http_cs);
        job->thread_active = 0;
        job->state = 0;
        job->canceled = 0;
        job->released = 0;
        job->proc = NULL;
        job->used = 0;
        LeaveCriticalSection(&g_http_cs);
        return -1;
    }
    CloseHandle(th);
    return slot + 1;
}

int32_t ssb_win_http_cancel(int32_t job_id) {
    if (job_id < 1 || job_id > SSB_HTTP_MAX_JOBS) return -1;
    ensure_http_cs();
    SsbHttpJob *job = &g_http_jobs[job_id - 1];
    int cancelled = 0;
    EnterCriticalSection(&g_http_cs);
    if (job->used && !job->released) {
        if (job->state == 1) {
            job->canceled = 1;
            job->state = 3; /* canceled */
            if (job->proc != NULL) {
                TerminateProcess(job->proc, 1);
            }
            cancelled = 1;
        } else if (job->state == 3) {
            cancelled = 1;
        }
    }
    LeaveCriticalSection(&g_http_cs);
    return cancelled ? 0 : -1;
}

int32_t ssb_win_http_poll(int32_t job_id) {
    if (job_id < 1 || job_id > SSB_HTTP_MAX_JOBS) return -1;
    ensure_http_cs();
    SsbHttpJob *job = &g_http_jobs[job_id - 1];
    int32_t result = -1;
    EnterCriticalSection(&g_http_cs);
    if (job->used && !job->released) {
        if (job->state == 1) result = 0; /* still running */
        else if (job->state == 2) result = job->status > 0 ? job->status : 200;
        else if (job->state == 3) result = -2; /* canceled */
        else result = -1;
    }
    LeaveCriticalSection(&g_http_cs);
    return result;
}

int32_t ssb_win_http_release(int32_t job_id) {
    if (job_id < 1 || job_id > SSB_HTTP_MAX_JOBS) return -1;
    ensure_http_cs();
    SsbHttpJob *job = &g_http_jobs[job_id - 1];
    EnterCriticalSection(&g_http_cs);
    if (!job->used) {
        LeaveCriticalSection(&g_http_cs);
        return -1;
    }
    if (job->thread_active) {
        job->released = 1;
        job->canceled = 1;
        job->state = 3;
        if (job->proc != NULL) {
            TerminateProcess(job->proc, 1);
        }
    } else {
        job->state = 0;
        job->canceled = 0;
        job->released = 0;
        job->proc = NULL;
        job->used = 0;
    }
    LeaveCriticalSection(&g_http_cs);
    return 0;
}

/* =========================================================================
 * 3. Loopback HTTP Server for YouTube IFrame Player + Embedded WebView2
 * ========================================================================= */
static const char SSB_PLAYER_HTML[] =
    "<!doctype html><html><head><meta charset='utf-8'>"
    "<meta name='referrer' content='strict-origin-when-cross-origin'>"
    "<style>html,body,#player{margin:0;padding:0;width:100%;height:100%;background:#0f1114;overflow:hidden;font-family:system-ui,sans-serif;color:#84817b;}"
    "#msg{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;font-size:12px;pointer-events:none;}"
    "</style></head><body><div id='player'></div><div id='msg'>Loading YouTube clip...</div>"
    "<script>"
    "var qs=new URLSearchParams(location.search);"
    "var cfg={v:qs.get('v')||'',start:parseFloat(qs.get('start')||'0'),end:parseFloat(qs.get('end')||'0'),loop:qs.get('loop')==='1',rate:parseFloat(qs.get('rate')||'1')};"
    "var player=null,ready=false;"
    "function applyMsg(t){var el=document.getElementById('msg');if(el)el.style.display=t?'flex':'none',el.textContent=t||'';}"
    "function reportTime(){if(!ready||!player||typeof player.getCurrentTime!=='function')return;try{var t=player.getCurrentTime();if(typeof t==='number'&&isFinite(t)&&window.chrome&&window.chrome.webview&&window.chrome.webview.postMessage){window.chrome.webview.postMessage('t:'+t.toFixed(3));}}catch(e){}}"
    "var tag=document.createElement('script');tag.src='https://www.youtube.com/iframe_api';"
    "document.head.appendChild(tag);"
    "window.onYouTubeIframeAPIReady=function(){"
    "  if(!cfg.v){applyMsg('No YouTube video ID');return;}"
    "  player=new YT.Player('player',{"
    "    width:'100%',height:'100%',videoId:cfg.v,"
    "    playerVars:{autoplay:0,controls:1,rel:0,modestbranding:1,playsinline:1,start:Math.floor(cfg.start),origin:location.origin},"
    "    events:{"
    "      onReady:function(){ready=true;applyMsg('');try{player.setPlaybackRate(cfg.rate);}catch(e){}try{player.cueVideoById({videoId:cfg.v,startSeconds:cfg.start,endSeconds:cfg.end>cfg.start?cfg.end:undefined});}catch(e){}reportTime();},"
    "      onStateChange:function(){reportTime();},"
    "      onError:function(ev){applyMsg('YouTube player error '+ev.data);}"
    "    }"
    "  });"
    "};"
    "setInterval(function(){"
    "  if(!ready||!player||typeof player.getPlayerState!=='function')return;"
    "  reportTime();"
    "  if(player.getPlayerState()!==1)return;"
    "  var t=player.getCurrentTime();"
    "  if(cfg.end>cfg.start && t>=cfg.end){"
    "    if(cfg.loop){player.seekTo(cfg.start,true);player.playVideo();}"
    "    else{player.pauseVideo();}"
    "  }"
    "},150);"
    "window.ssbPlay=function(){if(!ready||!player)return;var t=player.getCurrentTime();if(cfg.end>cfg.start && (t<cfg.start-0.3||t>=cfg.end-0.1)){player.seekTo(cfg.start,true);}player.playVideo();};"
    "window.ssbPause=function(){if(ready&&player)player.pauseVideo();};"
    "window.ssbSeek=function(sec){if(ready&&player){try{player.seekTo(sec,true);reportTime();}catch(e){}}};"
    "window.ssbSetLoop=function(b){cfg.loop=!!b;};"
    "window.ssbSetRange=function(s0,s1,lp){cfg.start=s0;cfg.end=s1;cfg.loop=!!lp;};"
    "window.ssbSetRate=function(r){cfg.rate=r;if(ready&&player){try{player.setPlaybackRate(r);}catch(e){}}};"
    "window.ssbLoad=function(v,s0,s1,lp,rt){cfg={v:v,start:s0,end:s1,loop:!!lp,rate:rt};if(!ready||!player)return;try{player.setPlaybackRate(rt);}catch(e){}try{player.cueVideoById({videoId:v,startSeconds:s0,endSeconds:s1>s0?s1:undefined});}catch(e){}reportTime();};"
    "</script></body></html>";

static volatile LONG g_http_started = 0;
static volatile uint16_t g_http_port = 0;

static DWORD WINAPI http_server_thread(LPVOID param) {
    SOCKET srv = (SOCKET)(uintptr_t)param;
    char req[2048];
    for (;;) {
        SOCKET cli = accept(srv, NULL, NULL);
        if (cli == INVALID_SOCKET) break;
        int n = recv(cli, req, (int)sizeof(req) - 1, 0);
        if (n > 0) {
            req[n] = '\0';
            if (strncmp(req, "GET /favicon", 12) == 0) {
                const char *nf = "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n";
                send(cli, nf, (int)strlen(nf), 0);
            } else {
                char hdr[256];
                int body_len = (int)(sizeof(SSB_PLAYER_HTML) - 1);
                int hlen = snprintf(hdr, sizeof(hdr),
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n"
                    "Content-Length: %d\r\nCache-Control: no-store\r\n"
                    "Referrer-Policy: strict-origin-when-cross-origin\r\n"
                    "Connection: close\r\n\r\n", body_len);
                send(cli, hdr, hlen, 0);
                send(cli, SSB_PLAYER_HTML, body_len, 0);
            }
        }
        closesocket(cli);
    }
    closesocket(srv);
    return 0;
}

static uint16_t ensure_http_server(void) {
    if (g_http_port != 0) return g_http_port;
    if (InterlockedCompareExchange(&g_http_started, 1, 0) != 0) {
        for (int i = 0; i < 50 && g_http_port == 0; i++) Sleep(5);
        return g_http_port;
    }
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return 0;
    SOCKET srv = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (srv == INVALID_SOCKET) return 0;
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = 0;
    if (bind(srv, (struct sockaddr *)&addr, sizeof(addr)) != 0 || listen(srv, 8) != 0) {
        closesocket(srv);
        return 0;
    }
    int alen = (int)sizeof(addr);
    if (getsockname(srv, (struct sockaddr *)&addr, &alen) != 0) {
        closesocket(srv);
        return 0;
    }
    g_http_port = ntohs(addr.sin_port);
    HANDLE th = CreateThread(NULL, 0, http_server_thread, (LPVOID)(uintptr_t)srv, 0, NULL);
    if (th) CloseHandle(th);
    return g_http_port;
}

/* --- WebView2 dynamic loader & minimal C COM handlers --- */
typedef HRESULT (STDAPICALLTYPE *CreateEnvWithOptionsFn)(
    PCWSTR browserExecutableFolder,
    PCWSTR userDataFolder,
    ICoreWebView2EnvironmentOptions *environmentOptions,
    ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *handler);

static HWND g_app_hwnd = NULL;
static WNDPROC g_orig_owner_proc = NULL;
static HWND g_wv_host = NULL;
static int g_wv_host_shown = 0;
static RECT g_wv_screen_rect = {0, 0, 0, 0};
static int g_wv_rgn_w = 0;
static int g_wv_rgn_h = 0;
static int g_wv_state = 0; /* 0=idle, 1=creating, 2=ready, -1=failed */
static float g_wv_last_x_pt = 20.0f;
static float g_wv_last_y_pt = 156.0f;
static float g_wv_last_w_pt = 408.0f;
static float g_wv_last_h_pt = 230.0f;
static float g_wv_last_left_pad = 20.0f;
static float g_wv_last_max_w = 1120.0f;
static float g_wv_last_outer_pad = 40.0f;
static CreateEnvWithOptionsFn g_create_env_fn = NULL;
static ICoreWebView2Controller *g_wv_ctrl = NULL;
static ICoreWebView2 *g_wv_view = NULL;
static int g_wv_want_visible = 0;
static int g_wv_mode = 0; /* 0=youtube embed HTML, 1=direct HTTPS URL (e.g. YouGlish) */
static int g_wv_loaded_mode = -1;
static RECT g_wv_bounds = {0, 0, 0, 0};
static char g_wv_vid[128] = {0};
static double g_wv_start = 0.0;
static double g_wv_end = 0.0;
static int g_wv_loop = 1;
static double g_wv_rate = 1.0;
static char g_wv_loaded_vid[128] = {0};
static double g_wv_loaded_start = -1.0;
static double g_wv_loaded_end = -1.0;
static int g_wv_loaded_loop = -1;
static double g_wv_loaded_rate = -1.0;
static char g_wv_url[2048] = {0};
static char g_wv_loaded_url[2048] = {0};
static int g_wv_navigated_once = 0;
static volatile LONGLONG g_wv_current_time_bits = 0;

static void wv_set_current_time(double sec) {
    if (sec < 0.0 || !isfinite(sec)) return;
    LONGLONG bits = 0;
    memcpy(&bits, &sec, sizeof(bits));
    InterlockedExchange64(&g_wv_current_time_bits, bits);
}

static void wv_exec_js(const char *js) {
    if (!g_wv_view || !js) return;
    wchar_t wjs[1024];
    int n = MultiByteToWideChar(CP_UTF8, 0, js, -1, wjs, 1024);
    if (n > 0) ICoreWebView2_ExecuteScript(g_wv_view, wjs, NULL);
}

static void wv_apply_state(void) {
    if (g_wv_state != 2 || !g_wv_ctrl || !g_wv_view) return;
    if (g_wv_bounds.right > g_wv_bounds.left && g_wv_bounds.bottom > g_wv_bounds.top) {
        ICoreWebView2Controller_put_Bounds(g_wv_ctrl, g_wv_bounds);
    }
    ICoreWebView2Controller_put_IsVisible(g_wv_ctrl, g_wv_want_visible ? TRUE : FALSE);
    if (!g_wv_want_visible) return;

    if (g_wv_mode == 1) {
        if (g_wv_url[0] == '\0') return;
        size_t ulen = strlen(g_wv_url);
        if (!ssb_is_safe_http_url(g_wv_url, ulen, 1)) return;
        if (g_wv_loaded_mode != 1 || strcmp(g_wv_url, g_wv_loaded_url) != 0) {
            wchar_t wurl[2048];
            if (ssb_utf8_to_wide_buf(g_wv_url, ulen, wurl, sizeof(wurl) / sizeof(wurl[0])) > 0) {
                ICoreWebView2_Navigate(g_wv_view, wurl);
                strncpy(g_wv_loaded_url, g_wv_url, sizeof(g_wv_loaded_url) - 1);
                g_wv_loaded_url[sizeof(g_wv_loaded_url) - 1] = '\0';
                g_wv_loaded_mode = 1;
                g_wv_navigated_once = 0;
                g_wv_loaded_vid[0] = '\0';
            }
        }
        return;
    }

    if (g_wv_vid[0] == '\0') return;
    if (!ssb_is_valid_yt_id(g_wv_vid, strlen(g_wv_vid))) return;

    int need_nav = (!g_wv_navigated_once || g_wv_loaded_mode != 0);
    int vid_changed = (strcmp(g_wv_vid, g_wv_loaded_vid) != 0);
    int range_changed = (fabs(g_wv_start - g_wv_loaded_start) > 0.05)
        || (fabs(g_wv_end - g_wv_loaded_end) > 0.05);

    if (vid_changed || need_nav) {
        uint16_t port = ensure_http_server();
        if (port == 0) return;
        wv_set_current_time(g_wv_start > 0.0 ? g_wv_start : 0.0);
        if (need_nav) {
            char url[512];
            snprintf(url, sizeof(url),
                "http://127.0.0.1:%u/player.html?v=%s&start=%.2f&end=%.2f&loop=%d&rate=%.2f",
                (unsigned)port, g_wv_vid, g_wv_start, g_wv_end, g_wv_loop ? 1 : 0, g_wv_rate);
            wchar_t wurl[512];
            if (MultiByteToWideChar(CP_UTF8, 0, url, -1, wurl, 512) > 0) {
                ICoreWebView2_Navigate(g_wv_view, wurl);
                g_wv_navigated_once = 1;
                g_wv_loaded_mode = 0;
                g_wv_loaded_url[0] = '\0';
            }
        } else {
            char js[512];
            snprintf(js, sizeof(js),
                "window.ssbLoad && window.ssbLoad('%s',%.2f,%.2f,%d,%.2f);",
                g_wv_vid, g_wv_start, g_wv_end, g_wv_loop ? 1 : 0, g_wv_rate);
            wv_exec_js(js);
        }
        strncpy(g_wv_loaded_vid, g_wv_vid, sizeof(g_wv_loaded_vid) - 1);
        g_wv_loaded_vid[sizeof(g_wv_loaded_vid) - 1] = '\0';
        g_wv_loaded_start = g_wv_start;
        g_wv_loaded_end = g_wv_end;
        g_wv_loaded_loop = g_wv_loop;
        g_wv_loaded_rate = g_wv_rate;
        return;
    }

    if (range_changed) {
        char js[256];
        snprintf(js, sizeof(js),
            "window.ssbSetRange && window.ssbSetRange(%.2f,%.2f,%d);",
            g_wv_start, g_wv_end, g_wv_loop ? 1 : 0);
        wv_exec_js(js);
        g_wv_loaded_start = g_wv_start;
        g_wv_loaded_end = g_wv_end;
        g_wv_loaded_loop = g_wv_loop;
    } else if (g_wv_loop != g_wv_loaded_loop) {
        wv_exec_js(g_wv_loop ? "window.ssbSetLoop && window.ssbSetLoop(true);" : "window.ssbSetLoop && window.ssbSetLoop(false);");
        g_wv_loaded_loop = g_wv_loop;
    }
    if (fabs(g_wv_rate - g_wv_loaded_rate) > 0.01) {
        char js[128];
        snprintf(js, sizeof(js), "window.ssbSetRate && window.ssbSetRate(%.2f);", g_wv_rate);
        wv_exec_js(js);
        g_wv_loaded_rate = g_wv_rate;
    }
}

/* WebMessageReceived handler (receives "t:<seconds>" from YouTube player JS) */
static HRESULT STDMETHODCALLTYPE msg_qi(ICoreWebView2WebMessageReceivedEventHandler *This, REFIID riid, void **ppv) {
    if (!ppv) return E_POINTER;
    if (ssb_guid_eq(riid, &IID_IUnknown) || ssb_guid_eq(riid, &IID_ICoreWebView2WebMessageReceivedEventHandler)) {
        *ppv = This;
        return S_OK;
    }
    *ppv = NULL;
    return E_NOINTERFACE;
}
static ULONG STDMETHODCALLTYPE msg_addref(ICoreWebView2WebMessageReceivedEventHandler *This) { (void)This; return 1; }
static ULONG STDMETHODCALLTYPE msg_release(ICoreWebView2WebMessageReceivedEventHandler *This) { (void)This; return 1; }
static HRESULT STDMETHODCALLTYPE msg_invoke(
    ICoreWebView2WebMessageReceivedEventHandler *This,
    ICoreWebView2 *sender,
    ICoreWebView2WebMessageReceivedEventArgs *args
) {
    (void)This; (void)sender;
    if (!args) return S_OK;
    LPWSTR wmsg = NULL;
    if (SUCCEEDED(ICoreWebView2WebMessageReceivedEventArgs_TryGetWebMessageAsString(args, &wmsg)) && wmsg) {
        if (wmsg[0] == L't' && wmsg[1] == L':') {
            double sec = wcstod(wmsg + 2, NULL);
            wv_set_current_time(sec);
        }
        CoTaskMemFree(wmsg);
    }
    return S_OK;
}
static ICoreWebView2WebMessageReceivedEventHandlerVtbl g_msg_vtbl = {
    msg_qi, msg_addref, msg_release, msg_invoke
};
static ICoreWebView2WebMessageReceivedEventHandler g_msg_handler = { &g_msg_vtbl };

/* ControllerCompleted handler */
static HRESULT STDMETHODCALLTYPE ctrl_qi(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *This, REFIID riid, void **ppv) {
    if (!ppv) return E_POINTER;
    if (ssb_guid_eq(riid, &IID_IUnknown) || ssb_guid_eq(riid, &IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler)) {
        *ppv = This;
        return S_OK;
    }
    *ppv = NULL;
    return E_NOINTERFACE;
}
static ULONG STDMETHODCALLTYPE ctrl_addref(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *This) { (void)This; return 1; }
static ULONG STDMETHODCALLTYPE ctrl_release(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *This) { (void)This; return 1; }
static HRESULT STDMETHODCALLTYPE ctrl_invoke(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *This, HRESULT hr, ICoreWebView2Controller *ctrl) {
    (void)This;
    if (FAILED(hr) || !ctrl) { g_wv_state = -1; return S_OK; }
    g_wv_ctrl = ctrl;
    ICoreWebView2Controller_AddRef(g_wv_ctrl);
    ICoreWebView2Controller_get_CoreWebView2(g_wv_ctrl, &g_wv_view);

    ICoreWebView2Controller2 *ctrl2 = NULL;
    if (SUCCEEDED(ICoreWebView2Controller_QueryInterface(g_wv_ctrl, &IID_ICoreWebView2Controller2, (void **)&ctrl2)) && ctrl2) {
        COREWEBVIEW2_COLOR bg = { 255, 15, 17, 20 };
        ICoreWebView2Controller2_put_DefaultBackgroundColor(ctrl2, bg);
        ICoreWebView2Controller2_Release(ctrl2);
    }
    if (g_wv_view) {
        ICoreWebView2Settings *settings = NULL;
        if (SUCCEEDED(ICoreWebView2_get_Settings(g_wv_view, &settings)) && settings) {
            ICoreWebView2Settings_put_AreDefaultContextMenusEnabled(settings, FALSE);
            ICoreWebView2Settings_put_IsStatusBarEnabled(settings, FALSE);
            ICoreWebView2Settings_put_IsZoomControlEnabled(settings, FALSE);
            ICoreWebView2Settings_put_IsWebMessageEnabled(settings, TRUE);
            ICoreWebView2Settings_Release(settings);
        }
        EventRegistrationToken msg_token;
        ICoreWebView2_add_WebMessageReceived(g_wv_view, &g_msg_handler, &msg_token);
    }
    g_wv_state = 2;
    wv_apply_state();
    return S_OK;
}
static ICoreWebView2CreateCoreWebView2ControllerCompletedHandlerVtbl g_ctrl_vtbl = {
    ctrl_qi, ctrl_addref, ctrl_release, ctrl_invoke
};
static ICoreWebView2CreateCoreWebView2ControllerCompletedHandler g_ctrl_handler = { &g_ctrl_vtbl };

/* EnvironmentCompleted handler */
static HRESULT STDMETHODCALLTYPE env_qi(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *This, REFIID riid, void **ppv) {
    if (!ppv) return E_POINTER;
    if (ssb_guid_eq(riid, &IID_IUnknown) || ssb_guid_eq(riid, &IID_ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler)) {
        *ppv = This;
        return S_OK;
    }
    *ppv = NULL;
    return E_NOINTERFACE;
}
static ULONG STDMETHODCALLTYPE env_addref(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *This) { (void)This; return 1; }
static ULONG STDMETHODCALLTYPE env_release(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *This) { (void)This; return 1; }
static HRESULT STDMETHODCALLTYPE env_invoke(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *This, HRESULT hr, ICoreWebView2Environment *env) {
    (void)This;
    if (FAILED(hr) || !env || !g_wv_host) { g_wv_state = -1; return S_OK; }
    HRESULT h2 = ICoreWebView2Environment_CreateCoreWebView2Controller(env, g_wv_host, &g_ctrl_handler);
    if (FAILED(h2)) g_wv_state = -1;
    return S_OK;
}
static ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandlerVtbl g_env_vtbl = {
    env_qi, env_addref, env_release, env_invoke
};
static ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler g_env_handler = { &g_env_vtbl };

static HWND get_app_hwnd(void) {
    if (g_app_hwnd && IsWindow(g_app_hwnd)) return g_app_hwnd;
    g_app_hwnd = FindWindowA(NULL, "Cent - Accent Trainer");
    return g_app_hwnd;
}

static float get_dpi_scale(HWND hwnd);
static void wv_apply_state(void);

static void ssb_reposition_wv_from_owner(HWND hwnd) {
    if (!g_wv_want_visible || !g_wv_host || !hwnd) return;
    if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) {
        if (g_wv_host_shown) {
            ShowWindow(g_wv_host, SW_HIDE);
            g_wv_host_shown = 0;
        }
        return;
    }
    RECT rc;
    if (!GetClientRect(hwnd, &rc)) return;
    float sc = get_dpi_scale(hwnd);
    float cw = (float)(rc.right - rc.left) / sc;
    float x_pt = g_wv_last_x_pt;
    if (g_wv_mode == 0) {
        float avail = cw - g_wv_last_outer_pad;
        float card_w = avail > g_wv_last_max_w ? g_wv_last_max_w : (avail < 500.0f ? 500.0f : avail);
        float card_x = (cw - card_w) * 0.5f;
        x_pt = card_x + g_wv_last_left_pad;
    }
    POINT pt;
    pt.x = (LONG)(x_pt * sc + 0.5f);
    pt.y = (LONG)(g_wv_last_y_pt * sc + 0.5f);
    ClientToScreen(hwnd, &pt);
    LONG sw = (LONG)(g_wv_last_w_pt * sc + 0.5f);
    LONG sh = (LONG)(g_wv_last_h_pt * sc + 0.5f);

    RECT next = { pt.x, pt.y, pt.x + sw, pt.y + sh };
    int rect_changed = !g_wv_host_shown
        || next.left != g_wv_screen_rect.left
        || next.top != g_wv_screen_rect.top
        || next.right != g_wv_screen_rect.right
        || next.bottom != g_wv_screen_rect.bottom;
    if (rect_changed) {
        SetWindowPos(g_wv_host, HWND_TOP, pt.x, pt.y, sw, sh, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER);
        g_wv_screen_rect = next;
        g_wv_host_shown = 1;
        g_wv_bounds.left = 0;
        g_wv_bounds.top = 0;
        g_wv_bounds.right = sw;
        g_wv_bounds.bottom = sh;
        if (g_wv_state == 2 && g_wv_ctrl) {
            ICoreWebView2Controller_put_Bounds(g_wv_ctrl, g_wv_bounds);
        }
    }
    if ((int)sw != g_wv_rgn_w || (int)sh != g_wv_rgn_h) {
        int rad = (int)(12.0f * sc + 0.5f);
        HRGN rgn = CreateRoundRectRgn(0, 0, (int)sw + 1, (int)sh + 1, rad * 2, rad * 2);
        if (rgn) SetWindowRgn(g_wv_host, rgn, TRUE);
        g_wv_rgn_w = (int)sw;
        g_wv_rgn_h = (int)sh;
    }
}

static LRESULT CALLBACK ssb_owner_wndproc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    LRESULT res = g_orig_owner_proc ? CallWindowProcW(g_orig_owner_proc, hwnd, msg, wp, lp) : DefWindowProcW(hwnd, msg, wp, lp);
    if (msg == WM_MOVE || msg == WM_SIZE || msg == WM_WINDOWPOSCHANGED || msg == WM_MOVING || msg == WM_SIZING || msg == WM_EXITSIZEMOVE) {
        ssb_reposition_wv_from_owner(hwnd);
    }
    return res;
}

static void ensure_webview_started(void) {
    if (g_wv_state != 0) return;
    HWND hwnd = get_app_hwnd();
    if (!hwnd) return;
    if (!g_orig_owner_proc) {
        g_orig_owner_proc = (WNDPROC)(void *)SetWindowLongPtrW(hwnd, GWLP_WNDPROC, (LONG_PTR)(void *)ssb_owner_wndproc);
    }
    if (!g_create_env_fn) {
        HMODULE mod = NULL;
        char exe_dir[MAX_PATH];
        DWORD n = GetModuleFileNameA(NULL, exe_dir, MAX_PATH);
        if (n > 0 && n < MAX_PATH) {
            char *slash = strrchr(exe_dir, '\\');
            if (slash) {
                slash[1] = '\0';
                char dll_path[MAX_PATH];
                snprintf(dll_path, sizeof(dll_path), "%sWebView2Loader.dll", exe_dir);
                mod = LoadLibraryA(dll_path);
            }
        }
        if (!mod) mod = LoadLibraryA("WebView2Loader.dll");
        if (!mod) { g_wv_state = -1; return; }
        g_create_env_fn = (CreateEnvWithOptionsFn)(void *)GetProcAddress(mod, "CreateCoreWebView2EnvironmentWithOptions");
        if (!g_create_env_fn) { g_wv_state = -1; return; }
    }
    CoInitializeEx(NULL, COINIT_APARTMENTTHREADED);
    if (!g_wv_host) {
        WNDCLASSA wc;
        memset(&wc, 0, sizeof(wc));
        wc.lpfnWndProc = DefWindowProcA;
        wc.hInstance = GetModuleHandleA(NULL);
        wc.lpszClassName = "SsbWebViewHost";
        RegisterClassA(&wc);
        g_wv_host = CreateWindowExA(
            WS_EX_TOOLWINDOW,
            "SsbWebViewHost",
            "",
            WS_POPUP | WS_CLIPCHILDREN,
            0, 0, 100, 100,
            hwnd, NULL, GetModuleHandleA(NULL), NULL);
        if (!g_wv_host) { g_wv_state = -1; return; }
    }
    ensure_http_server();

    wchar_t data_dir[MAX_PATH];
    const char *env_dir = getenv("SSB_WEBVIEW_DATA");
    const char *appdata = getenv("APPDATA");
    char dir_utf8[MAX_PATH];
    if (env_dir && env_dir[0]) {
        snprintf(dir_utf8, sizeof(dir_utf8), "%s", env_dir);
    } else if (appdata && appdata[0]) {
        snprintf(dir_utf8, sizeof(dir_utf8), "%s\\CentAccentTrainer\\webview2", appdata);
    } else {
        snprintf(dir_utf8, sizeof(dir_utf8), "webview2-data");
    }
    MultiByteToWideChar(CP_UTF8, 0, dir_utf8, -1, data_dir, MAX_PATH);

    g_wv_state = 1;
    HRESULT hr = g_create_env_fn(NULL, data_dir, NULL, &g_env_handler);
    if (FAILED(hr)) g_wv_state = -1;
}

static float get_dpi_scale(HWND hwnd) {
    if (!hwnd) return 1.0f;
    UINT dpi = GetDpiForWindow(hwnd);
    if (dpi == 0) return 1.0f;
    return (float)dpi / 96.0f;
}

float ssb_win_client_width_pt(void) {
    HWND hwnd = get_app_hwnd();
    if (!hwnd) return 1160.0f;
    RECT rc;
    if (!GetClientRect(hwnd, &rc)) return 1160.0f;
    float sc = get_dpi_scale(hwnd);
    return (float)(rc.right - rc.left) / sc;
}

int32_t ssb_win_webview_hide(void);

int32_t ssb_win_webview_sync(
    int32_t visible,
    float x_pt, float y_pt, float w_pt, float h_pt,
    const uint8_t *vid_ptr, size_t vid_len,
    double start_sec, double end_sec,
    int32_t loop_on, double rate
) {
    HWND hwnd = get_app_hwnd();
    int can_show = visible && hwnd && IsWindowVisible(hwnd) && !IsIconic(hwnd);
    if (!can_show) {
        return ssb_win_webview_hide();
    }

    g_wv_want_visible = 1;
    g_wv_mode = 0;
    copy_cstr(g_wv_vid, sizeof(g_wv_vid), vid_ptr, vid_len);
    g_wv_start = start_sec;
    g_wv_end = end_sec;
    g_wv_loop = loop_on ? 1 : 0;
    g_wv_rate = rate > 0.1 ? rate : 1.0;

    float sc = get_dpi_scale(hwnd);
    g_wv_last_x_pt = x_pt;
    g_wv_last_y_pt = y_pt;
    g_wv_last_w_pt = w_pt;
    g_wv_last_h_pt = h_pt;

    POINT pt;
    pt.x = (LONG)(x_pt * sc + 0.5f);
    pt.y = (LONG)(y_pt * sc + 0.5f);
    ClientToScreen(hwnd, &pt);
    LONG sw = (LONG)(w_pt * sc + 0.5f);
    LONG sh = (LONG)(h_pt * sc + 0.5f);

    g_wv_bounds.left = 0;
    g_wv_bounds.top = 0;
    g_wv_bounds.right = sw;
    g_wv_bounds.bottom = sh;

    ensure_webview_started();
    ssb_reposition_wv_from_owner(hwnd);
    wv_apply_state();
    return g_wv_state;
}

int32_t ssb_win_webview_sync_url(
    int32_t visible,
    float x_pt, float y_pt, float w_pt, float h_pt,
    const uint8_t *url_ptr, size_t url_len
) {
    HWND hwnd = get_app_hwnd();
    int can_show = visible && hwnd && IsWindowVisible(hwnd) && !IsIconic(hwnd);
    if (!can_show) {
        return ssb_win_webview_hide();
    }
    char url[sizeof(g_wv_url)];
    if (copy_cstr_exact(url, sizeof(url), url_ptr, url_len) != 0) {
        return -2;
    }
    if (!ssb_is_safe_http_url(url, url_len, 1)) {
        return -2;
    }

    g_wv_want_visible = 1;
    g_wv_mode = 1;
    memcpy(g_wv_url, url, url_len + 1);

    float sc = get_dpi_scale(hwnd);
    g_wv_last_x_pt = x_pt;
    g_wv_last_y_pt = y_pt;
    g_wv_last_w_pt = w_pt;
    g_wv_last_h_pt = h_pt;

    POINT pt;
    pt.x = (LONG)(x_pt * sc + 0.5f);
    pt.y = (LONG)(y_pt * sc + 0.5f);
    ClientToScreen(hwnd, &pt);
    LONG sw = (LONG)(w_pt * sc + 0.5f);
    LONG sh = (LONG)(h_pt * sc + 0.5f);

    g_wv_bounds.left = 0;
    g_wv_bounds.top = 0;
    g_wv_bounds.right = sw;
    g_wv_bounds.bottom = sh;

    ensure_webview_started();
    ssb_reposition_wv_from_owner(hwnd);
    wv_apply_state();
    return g_wv_state;
}

int32_t ssb_win_webview_cmd(int32_t cmd) {
    if (g_wv_state != 2 || !g_wv_view || g_wv_mode != 0 || g_wv_loaded_mode != 0) return -1;
    if (cmd == 1) wv_exec_js("window.ssbPlay && window.ssbPlay();");
    else if (cmd == 2) wv_exec_js("window.ssbPause && window.ssbPause();");
    else if (cmd == 3) wv_exec_js("window.ssbSeek && typeof cfg!=='undefined' && window.ssbSeek(cfg.start);");
    return 0;
}

double ssb_win_webview_current_time(void) {
    LONGLONG bits = InterlockedCompareExchange64(&g_wv_current_time_bits, 0, 0);
    double sec = 0.0;
    memcpy(&sec, &bits, sizeof(sec));
    return sec;
}

int32_t ssb_win_webview_hide(void) {
    g_wv_want_visible = 0;
    if (g_wv_host && g_wv_host_shown) {
        ShowWindow(g_wv_host, SW_HIDE);
        g_wv_host_shown = 0;
    }
    if (g_wv_state == 2 && g_wv_ctrl) {
        ICoreWebView2Controller_put_IsVisible(g_wv_ctrl, FALSE);
    }
    return 0;
}

#else

int32_t ssb_win_rec_start(void) { return -1; }
float   ssb_win_rec_level(void) { return 0.0f; }
int64_t ssb_win_rec_ms(void) { return 0; }
int32_t ssb_win_rec_stop(const uint8_t *path_ptr, size_t path_len) { (void)path_ptr; (void)path_len; return -1; }
int32_t ssb_win_play_start(const uint8_t *path_ptr, size_t path_len, int64_t duration_ms) { (void)path_ptr; (void)path_len; (void)duration_ms; return -1; }
int32_t ssb_win_play_wav(const uint8_t *path_ptr, size_t path_len) { (void)path_ptr; (void)path_len; return -1; }
int32_t ssb_win_play_seek(float progress) { (void)progress; return -1; }
int32_t ssb_win_play_pause(void) { return -1; }
int32_t ssb_win_play_resume(void) { return -1; }
int32_t ssb_win_play_stop(void) { return -1; }
int32_t ssb_win_play_state(void) { return 0; }
float   ssb_win_play_progress(void) { return 0.0f; }
int64_t ssb_win_play_duration_ms(void) { return 0; }
int32_t ssb_win_file_dialog_save(
    const uint8_t *default_name_ptr, size_t default_name_len,
    uint8_t *out_buf, size_t out_cap
) {
    (void)default_name_ptr; (void)default_name_len; (void)out_buf; (void)out_cap;
    return 0;
}
int32_t ssb_win_file_dialog_open(uint8_t *out_buf, size_t out_cap) {
    (void)out_buf; (void)out_cap;
    return 0;
}
int64_t ssb_win_now_ms(void) { return 0; }
int32_t ssb_win_open_url(const uint8_t *url_ptr, size_t url_len) { (void)url_ptr; (void)url_len; return -1; }
int32_t ssb_win_http_start_gemini_audio(
    const uint8_t *url_ptr, size_t url_len,
    const uint8_t *hdr_path_ptr, size_t hdr_path_len,
    const uint8_t *wav_path_ptr, size_t wav_path_len,
    const uint8_t *video_url_ptr, size_t video_url_len,
    int64_t start_sec, int64_t end_sec,
    const uint8_t *prompt_path_ptr, size_t prompt_path_len,
    const uint8_t *body_path_ptr, size_t body_path_len,
    const uint8_t *out_path_ptr, size_t out_path_len,
    int32_t mode
) {
    (void)url_ptr; (void)url_len; (void)hdr_path_ptr; (void)hdr_path_len;
    (void)wav_path_ptr; (void)wav_path_len; (void)video_url_ptr; (void)video_url_len;
    (void)start_sec; (void)end_sec; (void)prompt_path_ptr; (void)prompt_path_len;
    (void)body_path_ptr; (void)body_path_len; (void)out_path_ptr; (void)out_path_len; (void)mode;
    return -1;
}
int32_t ssb_win_clipboard_set(const uint8_t *utf8_ptr, size_t utf8_len) { (void)utf8_ptr; (void)utf8_len; return -1; }
int32_t ssb_win_http_start(
    const uint8_t *method_ptr, size_t method_len,
    const uint8_t *url_ptr, size_t url_len,
    const uint8_t *hdr_path_ptr, size_t hdr_path_len,
    const uint8_t *body_path_ptr, size_t body_path_len,
    const uint8_t *out_path_ptr, size_t out_path_len
) {
    (void)method_ptr; (void)method_len; (void)url_ptr; (void)url_len;
    (void)hdr_path_ptr; (void)hdr_path_len; (void)body_path_ptr; (void)body_path_len;
    (void)out_path_ptr; (void)out_path_len;
    return -1;
}

int32_t ssb_win_http_cancel(int32_t job_id) { (void)job_id; return -1; }
int32_t ssb_win_http_poll(int32_t job_id) { (void)job_id; return -1; }
int32_t ssb_win_http_release(int32_t job_id) { (void)job_id; return -1; }
float   ssb_win_client_width_pt(void) { return 1160.0f; }
int32_t ssb_win_webview_hide(void);

int32_t ssb_win_webview_sync(
    int32_t visible, float x_pt, float y_pt, float w_pt, float h_pt,
    const uint8_t *vid_ptr, size_t vid_len,
    double start_sec, double end_sec, int32_t loop_on, double rate
) {
    (void)visible; (void)x_pt; (void)y_pt; (void)w_pt; (void)h_pt;
    (void)vid_ptr; (void)vid_len; (void)start_sec; (void)end_sec;
    (void)loop_on; (void)rate;
    return -1;
}
int32_t ssb_win_webview_sync_url(
    int32_t visible, float x_pt, float y_pt, float w_pt, float h_pt,
    const uint8_t *url_ptr, size_t url_len
) {
    (void)visible; (void)x_pt; (void)y_pt; (void)w_pt; (void)h_pt;
    (void)url_ptr; (void)url_len;
    return -1;
}
int32_t ssb_win_webview_cmd(int32_t cmd) { (void)cmd; return -1; }
double  ssb_win_webview_current_time(void) { return 0.0; }
int32_t ssb_win_webview_hide(void) { return 0; }

#endif
