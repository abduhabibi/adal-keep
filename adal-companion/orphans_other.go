//go:build !windows

package main

import "errors"

func processList() ([]procInfo, error) { return nil, errors.New("only on Windows") }
func killPID(int) error              { return errors.New("only on Windows") }
