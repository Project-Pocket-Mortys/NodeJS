// Android x86_64 test fixture. One local UDP client per emulator.
// ADB shell -T carries fixed-size movement frames in both directions.
package main

import (
	"fmt"
	"io"
	"net"
	"os"
	"sync/atomic"
)

func main() {
	socket, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 13001})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	defer socket.Close()
	var client atomic.Pointer[net.UDPAddr]
	go func() {
		var packet [25]byte
		for {
			n, addr, err := socket.ReadFromUDP(packet[:])
			if err != nil {
				return
			}
			if n != 24 {
				continue
			}
			client.Store(addr)
			if _, err := os.Stdout.Write(packet[:24]); err != nil {
				return
			}
		}
	}()
	fmt.Fprintln(os.Stderr, "ready")
	var frame [24]byte
	for {
		if _, err := io.ReadFull(os.Stdin, frame[:]); err != nil {
			return
		}
		if addr := client.Load(); addr != nil {
			if _, err := socket.WriteToUDP(frame[:], addr); err != nil {
				return
			}
		}
	}
}
