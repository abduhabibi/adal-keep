//go:build windows

package main

import (
	"context"
	"encoding/json"
	"os/exec"
	"strconv"
	"time"
)

func processList() ([]procInfo, error) {
	// Never waits for ever (a stuck WMI held the own copy's start, and with it the whole loop).
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
		"Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,ExecutablePath | ConvertTo-Json -Compress")
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		return nil, err
	}
	var list []procInfo
	if err := json.Unmarshal(out, &list); err != nil {
		return nil, err
	}
	return list, nil
}

func killPID(pid int) error {
	cmd := exec.Command("taskkill.exe", "/F", "/PID", strconv.Itoa(pid))
	hideWindow(cmd)
	return cmd.Run()
}
