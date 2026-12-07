// Rebuild in an x86 MSVC developer prompt: cl /nologo /O1 /EHsc /MT /W4 /std:c++17 pb-run-job.cpp /link /Brepro /SUBSYSTEM:CONSOLE
// Wine may reparent PBVM workers outside the Unix launcher's process group. Put the
// Windows tree in a private Job before its first instruction. EOF on DSH's private
// stdin pipe is the stop request (also works if the DSH host disappears).
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstdio>
#include <string>

static DWORD fail(const char* operation) {
    const DWORD code = GetLastError();
    std::fprintf(stderr, "World PB supervisor: %s failed (%lu)\n", operation, code);
    return 1;
}

// Quote one argument using the Windows CRT backslash/quote rules, not cmd.exe.
static void appendArg(std::wstring& line, const wchar_t* arg) {
    if (!line.empty()) line += L' ';
    line += L'"';
    size_t slashes = 0;
    for (; *arg; ++arg) {
        if (*arg == L'\\') { ++slashes; continue; }
        line.append(*arg == L'"' ? 2 * slashes + 1 : slashes, L'\\');
        line += *arg; slashes = 0;
    }
    line.append(2 * slashes, L'\\'); line += L'"';
}

static DWORD WINAPI watchPipe(void* job) {
    char byte; DWORD count;
    // This is a one-way lifetime pipe, never project input. Closing it is enough.
    while (ReadFile(GetStdHandle(STD_INPUT_HANDLE), &byte, 1, &count, nullptr) && count) {}
    if (!TerminateJobObject(job, ERROR_CANCELLED)) ExitProcess(fail("TerminateJobObject"));
    return 0;
}

int wmain(int argc, wchar_t** argv) {
    if (argc < 2 || GetFileType(GetStdHandle(STD_INPUT_HANDLE)) != FILE_TYPE_PIPE) return 2;
    HANDLE job = CreateJobObjectW(nullptr, nullptr);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!job || !SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof limits)) return fail("create job");
    SECURITY_ATTRIBUTES sa{sizeof sa, nullptr, TRUE};
    HANDLE nul = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_EXISTING, 0, nullptr);
    if (nul == INVALID_HANDLE_VALUE) return fail("open NUL");
    STARTUPINFOW si{}; si.cb = sizeof si; si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdInput = nul; si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE); si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
    PROCESS_INFORMATION pi{}; std::wstring line;
    for (int i=1; i<argc; ++i) appendArg(line, argv[i]);
    if (!CreateProcessW(argv[1], &line[0], nullptr, nullptr, TRUE, CREATE_SUSPENDED, nullptr, nullptr, &si, &pi)) return fail("CreateProcess");
    if (!AssignProcessToJobObject(job, pi.hProcess)) {
        const DWORD code = fail("AssignProcessToJobObject"); TerminateProcess(pi.hProcess, 1); return code;
    }
    HANDLE watcher = CreateThread(nullptr, 0, watchPipe, job, 0, nullptr);
    if (!watcher || ResumeThread(pi.hThread) == DWORD(-1)) return fail("start worker");
    CloseHandle(watcher); CloseHandle(pi.hThread);
    if (WaitForSingleObject(pi.hProcess, INFINITE) != WAIT_OBJECT_0) return fail("wait for worker");
    DWORD code; if (!GetExitCodeProcess(pi.hProcess, &code)) return fail("read exit code");
    // Process exit closes the private job and finishes any remaining descendants.
    ExitProcess(code);
}
