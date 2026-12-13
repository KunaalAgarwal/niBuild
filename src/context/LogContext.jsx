import { createContext, useContext, useState, useCallback, useRef } from 'react';

const LogContext = createContext(null);

let nextLogId = 0;

export function LogProvider({ children }) {
    const [logEntries, setLogEntries] = useState([]);
    const scopeRef = useRef('manager');

    const setScope = useCallback((scope) => {
        scopeRef.current = scope;
    }, []);

    const clearLog = useCallback((scope) => {
        if (scope != null) {
            setLogEntries((prev) => prev.filter((e) => e.scope !== scope));
        } else {
            setLogEntries([]);
        }
    }, []);

    const addLog = useCallback((message, variant) => {
        const scope = scopeRef.current;
        setLogEntries((prev) => [...prev, { id: ++nextLogId, message, variant, timestamp: Date.now(), scope }]);
    }, []);

    const showError = useCallback((message) => addLog(message, 'danger'), [addLog]);
    const showWarning = useCallback((message) => addLog(message, 'warning'), [addLog]);
    const showSuccess = useCallback((message) => addLog(message, 'success'), [addLog]);
    const showInfo = useCallback((message) => addLog(message, 'info'), [addLog]);

    return (
        <LogContext.Provider value={{ showError, showWarning, showSuccess, showInfo, logEntries, clearLog, setScope }}>
            {children}
        </LogContext.Provider>
    );
}

export function useLog() {
    const context = useContext(LogContext);
    if (!context) {
        throw new Error('useLog must be used within a LogProvider');
    }
    return context;
}
