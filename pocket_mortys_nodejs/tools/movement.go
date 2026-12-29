// Android x86_64 test fixture. One local UDP client per emulator.
// ADB shell -T carries fixed-size movement frames in both directions.
package main

import (
	"encoding/hex"
	"fmt"
	"io"
	"net"
	"os"
	"strconv"
	"sync/atomic"
)

func main() {
	// Windows adb shell can translate CR/LF and EOF bytes in both directions.
	input := hex.NewDecoder(os.Stdin)
	output := hex.NewEncoder(os.Stdout)
	if len(os.Args) != 3 {
		os.Exit(2)
	}
	mode := os.Args[1]
	port, err := strconv.Atoi(os.Args[2])
	if err != nil || port < 1 || port > 65535 {
		os.Exit(2)
	}
	if mode == "http" {
		conn, err := net.Dial("tcp4", "127.0.0.1:"+strconv.Itoa(port))
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		defer conn.Close()
		go func() {
			io.Copy(conn, input)
			conn.Close()
		}()
		io.Copy(output, conn)
		return
	}
	// In check mode a separate process acts as the client on the device.
	probe := mode == "probe"
	if !probe && mode != "relay" {
		os.Exit(2)
	}
	relay := &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: port}
	bind := *relay
	if probe {
		bind.Port = 0
	}
	socket, err := net.ListenUDP("udp4", &bind)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	defer socket.Close()
	var client atomic.Pointer[net.UDPAddr]
	if probe {
		client.Store(relay)
	}
	go func() {
		var packet [25]byte
		for {
			n, addr, err := socket.ReadFromUDP(packet[:])
			if err != nil {
				return
			}
			if n != 24 || (probe && addr.Port != relay.Port) {
				continue
			}
			client.Store(addr)
			if _, err := output.Write(packet[:24]); err != nil {
				return
			}
		}
	}()
	fmt.Fprintln(os.Stderr, "ready")
	var frame [24]byte
	for {
		if _, err := io.ReadFull(input, frame[:]); err != nil {
			return
		}
		if addr := client.Load(); addr != nil {
			if _, err := socket.WriteToUDP(frame[:], addr); err != nil {
				return
			}
		}
	}
}
