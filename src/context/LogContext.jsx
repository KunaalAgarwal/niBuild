import { createContext, useContext, useState, useCallback } from 'react';

const LogContext = createContext(null);

let nextLogId = 0;

export function LogProvider({ children }) {
    const [logEntries, setLogEntries] = useState([]);

    const clearLog = useCallback(() => setLogEntries([]), []);

    const addLog = useCallback((message, variant) => {
        setLogEntries((prev) => [...prev, { id: ++nextLogId, message, variant, timestamp: Date.now() }]);
    }, []);

    const showError = useCallback((message) => addLog(message, 'danger'), [addLog]);
    const showWarning = useCallback((message) => addLog(message, 'warning'), [addLog]);
    const showSuccess = useCallback((message) => addLog(message, 'success'), [addLog]);
    const showInfo = useCallback((message) => addLog(message, 'info'), [addLog]);

    return (
        <LogContext.Provider value={{ showError, showWarning, showSuccess, showInfo, logEntries, clearLog }}>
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
